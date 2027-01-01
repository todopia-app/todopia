package tools

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/unsplash"
	"todopia/server/internal/sync/entity"
)

// Covers of tasks and lists (ADR 0020): a photo of Unsplash, chosen by the person, as in the app's picker. Unsplash forbids
// automated use, so a search is for words the person gave, and nothing here puts a cover by itself.

const (
	toolFindCoverPhotos = "find_cover_photos"
	toolSetCovers       = "set_covers"
)

// Covers is Unsplash (platform/unsplash.Client).
type Covers interface {
	Configured() bool
	Search(ctx context.Context, q string, page int) (unsplash.Page, error)
	Photo(ctx context.Context, id string) (unsplash.Photo, error)
	// Track tells Unsplash that a photo is used, as its terms ask.
	Track(ctx context.Context, downloadLocation string) error
}

// The picker's own limits (api/coverapi), the same buckets: a person has one allowance, whoever searches for them.
var (
	coverSearchRule = ratelimit.Rule{Name: "cover-search", Burst: 30, Per: time.Minute}
	coverUseRule    = ratelimit.Rule{Name: "cover-use", Burst: 60, Per: time.Minute}
)

// FindPhotosIn is find_cover_photos' input.
type FindPhotosIn struct {
	Query string `json:"query" jsonschema:"What the picture should show, in English (mountain lake); at most 100 characters."`
	Page  int    `json:"page,omitempty" jsonschema:"1 to 3."`
}

// PhotoOut is a photo a cover can be.
type PhotoOut struct {
	Photo   string `json:"photo" jsonschema:"Its id, for set_covers."`
	Shows   string `json:"shows,omitempty" jsonschema:"What it shows, in Unsplash's words."`
	Author  string `json:"author" jsonschema:"The photographer: name them when you show it."`
	Preview string `json:"preview" jsonschema:"A small picture of it."`
	Page    string `json:"page" jsonschema:"Its page on Unsplash."`
}

// FindPhotosOut is find_cover_photos' answer.
type FindPhotosOut struct {
	Photos []PhotoOut `json:"photos"`
}

// CoverIn is one task's or list's cover.
type CoverIn struct {
	Task    string `json:"task,omitempty" jsonschema:"The task's id. Give task or list."`
	List    string `json:"list,omitempty" jsonschema:"The list's id or name."`
	Photo   string `json:"photo,omitempty" jsonschema:"The id of a photo (find_cover_photos) or the link to its page on unsplash.com. Pictures from elsewhere cannot be covers."`
	Remove  bool   `json:"remove,omitempty" jsonschema:"true takes the cover away; a task then shows none even when its list has one."`
	UseList bool   `json:"use_list_cover,omitempty" jsonschema:"For a task: true shows its list's cover again."`
	FocusX  *int   `json:"focus_x,omitempty" jsonschema:"Which part of the picture shows when it is cut: 0 (left) to 100 (right); 50 for a new one."`
	FocusY  *int   `json:"focus_y,omitempty" jsonschema:"0 (top) to 100 (bottom)."`
}

// SetCoversIn is set_covers' input.
type SetCoversIn struct {
	Covers  []CoverIn `json:"covers" jsonschema:"1 to 20."`
	Summary string    `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

func addFindCoverPhotos(s *mcp.Server, t *toolset) {
	tool := readTool(toolFindCoverPhotos, "Find photos for a cover",
		"Searches Unsplash for photos that can be the cover of a task or a list. Only when the person asked for a cover: show them a few and let them choose, "+
			"then set_covers.")
	tool.Annotations.OpenWorldHint = new(true)
	add(s, t, tool, t.findCoverPhotos)
}

func addSetCovers(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolSetCovers, "Set covers",
		"Puts a photo on tasks or lists as their cover, moves which part of it shows, or takes it away, in one change the person can undo. Only the covers the "+
			"person asked for. For books and pins use manage_books and manage_life_pages, which take any picture's link.", false), t.setCovers)
}

var errNoCovers error = &refusal{msg: "Covers are not available here right now: try again later."}

// coverError is a failure of Unsplash in words, "" for one of todopia's own.
func coverError(err error) error {
	var quota *unsplash.QuotaError
	switch {
	case errors.Is(err, unsplash.ErrNoPhoto):
		return errors.New("no such photo is on Unsplash")
	case errors.As(err, &quota), errors.Is(err, unsplash.ErrNotConfigured), errors.Is(err, unsplash.ErrUpstream):
		return errNoCovers
	}
	return broken{err}
}

func (t *toolset) allowCover(c Caller, rule ratelimit.Rule) error {
	if t.d.Covers == nil || !t.d.Covers.Configured() {
		return errNoCovers
	}
	if t.d.Limits != nil {
		if ok, wait := t.d.Limits.Allow(ratelimit.Check{Rule: rule, Key: c.UserID.String()}); !ok {
			return tooMany(wait)
		}
	}
	return nil
}

func (t *toolset) findCoverPhotos(ctx context.Context, c Caller, in FindPhotosIn) (FindPhotosOut, error) {
	words, err := oneLine("the query", in.Query, 100)
	if err != nil {
		return FindPhotosOut{}, &refusal{msg: upperFirst(err.Error()) + "."}
	}
	page := max(in.Page, 1)
	if page > 3 {
		return FindPhotosOut{}, &refusal{msg: "There are at most 3 pages: try other words."}
	}
	if err := t.allowCover(c, coverSearchRule); err != nil {
		return FindPhotosOut{}, err
	}
	found, err := t.d.Covers.Search(ctx, strings.ToLower(words), page)
	if err != nil {
		if r, ok := asRefusal(coverError(err)); ok {
			return FindPhotosOut{}, r
		}
		return FindPhotosOut{}, fmt.Errorf("%s: %w", toolFindCoverPhotos, err)
	}
	out := FindPhotosOut{Photos: []PhotoOut{}}
	for _, p := range found.Photos {
		out.Photos = append(out.Photos, PhotoOut{Photo: p.ID, Shows: p.Alt, Author: p.AuthorName, Preview: smallPhoto(p.Raw),
			Page: "https://unsplash.com/photos/" + p.ID + "?utm_source=todopia&utm_medium=referral"})
	}
	return out, nil
}

// smallPhoto is raw 400 px wide (the web's unsplashRendition).
func smallPhoto(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	v := u.Query()
	v.Set("w", "400")
	v.Set("q", "60")
	v.Set("auto", "format")
	u.RawQuery = v.Encode()
	return u.String()
}

// photoID is the id of a photo given as itself or as its page's link, https://unsplash.com/photos/a-lake-Dwu85P9SOIk: the
// id is the address's last 11 characters.
func photoID(s string) (string, error) {
	s = strings.TrimSpace(s)
	if !strings.Contains(s, "/") {
		return s, nil
	}
	u, err := url.Parse(s)
	if err != nil || (u.Hostname() != "unsplash.com" && u.Hostname() != "www.unsplash.com") {
		return "", errors.New("a cover is a photo of Unsplash: give its id (find_cover_photos) or the link to its page on unsplash.com")
	}
	_, last, ok := strings.Cut(strings.TrimSuffix(u.Path, "/"), "/photos/")
	if !ok || len(last) < 11 || strings.Contains(last, "/") {
		return "", errors.New("the link is not that of one photo's page on unsplash.com")
	}
	return last[len(last)-11:], nil
}

const maxCovers = 20

func (t *toolset) setCovers(ctx context.Context, c Caller, in SetCoversIn) (ChangeOut, error) {
	switch n := len(in.Covers); {
	case n == 0:
		return ChangeOut{}, &refusal{msg: "Give at least one task or list and its cover."}
	case n > maxCovers:
		return ChangeOut{}, &refusal{msg: fmt.Sprintf("At most %d covers in one call; this one has %d: send them in parts.", maxCovers, n)}
	}
	summary, err := readSummary(in.Summary)
	if err != nil {
		return ChangeOut{}, err
	}
	lists, err := t.readLists(ctx, c.WorkspaceID)
	if err != nil {
		return ChangeOut{}, fmt.Errorf("%s: %w", toolSetCovers, err)
	}
	var muts []*pb.Mutation
	var parts []part
	var names, used []string
	var items []ItemOut
	seen := map[uuid.UUID]bool{}
	for i, cv := range in.Covers {
		refuse := func(name string, err error) (ChangeOut, error) {
			if r, ok := asRefusal(err); ok {
				return ChangeOut{}, r
			}
			return ChangeOut{}, itemRefusal(toolSetCovers, numbered("Cover", i, name), err)
		}
		if err := checkCover(cv); err != nil {
			return refuse("", err)
		}
		at, err := t.coverTarget(ctx, c, lists, cv)
		if err != nil {
			return refuse("", err)
		}
		if seen[at.id] {
			return refuse(at.item.Name, errors.New("it has a cover earlier in this call: give each once"))
		}
		seen[at.id] = true
		next, track, err := t.nextCover(ctx, c, cv, at)
		if err != nil {
			return refuse(at.item.Name, err)
		}
		names, items = append(names, numbered("Cover", i, at.item.Name)), append(items, at.item)
		if proto.Equal(next, at.cover) {
			continue
		}
		if track != "" {
			used = append(used, track)
		}
		m := &pb.Mutation{Id: at.id.String(), Op: pb.Op_OP_UPDATE, Mask: &fieldmaskpb.FieldMask{Paths: []string{"cover"}}}
		if at.item.Kind == "list" {
			m.Entity, m.Patch = pb.EntityKind_ENTITY_KIND_LIST, &pb.Mutation_List{List: &pb.List{Cover: next}}
		} else {
			m.Entity, m.Patch = pb.EntityKind_ENTITY_KIND_TASK, &pb.Mutation_Task{Task: &pb.Task{Cover: next}}
		}
		muts, parts = append(muts, m), append(parts, part{item: i})
	}
	out := ChangeOut{Summary: summary, Done: items, Failed: []Failure{}}
	if len(muts) == 0 {
		return changed(out, uuid.Nil), nil
	}
	if summary == "" {
		out.Summary = countSummary("Changed", len(muts), "cover")
	}
	id, results, err := t.push(ctx, c, toolSetCovers, out.Summary, muts)
	if err != nil {
		return ChangeOut{}, err
	}
	done, failed := failures(parts, results, names)
	out.Failed, out.Done = failed, []ItemOut{}
	for i, it := range items {
		if done[i] {
			out.Done = append(out.Done, it)
		}
	}
	if id != uuid.Nil {
		t.trackPhotos(ctx, used)
	}
	return changed(out, id), nil
}

// trackPhotos tells Unsplash which photos are used now, after the answer: nobody waits for it, and a failure is only logged.
func (t *toolset) trackPhotos(ctx context.Context, used []string) {
	if len(used) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	go func() {
		defer cancel()
		for _, loc := range used {
			if err := t.d.Covers.Track(ctx, loc); err != nil { // it names neither the address nor the key
				t.d.Log.WarnContext(ctx, "assistants: cover: download trigger failed", "error", err)
			}
		}
	}()
}

func checkCover(cv CoverIn) error {
	ways := 0
	for _, b := range []bool{cv.Photo != "", cv.Remove, cv.UseList} {
		if b {
			ways++
		}
	}
	focus := cv.FocusX != nil || cv.FocusY != nil
	switch {
	case (cv.Task == "") == (cv.List == ""):
		return errors.New("give a task or a list")
	case ways > 1:
		return errors.New("give one of photo, remove and use_list_cover")
	case ways == 0 && !focus:
		return errors.New("nothing to change: give a photo, a focus, remove or use_list_cover")
	case cv.UseList && cv.Task == "":
		return errors.New("use_list_cover is for a task")
	case focus && (cv.Remove || cv.UseList):
		return errors.New("a focus goes with a photo")
	}
	for _, f := range []*int{cv.FocusX, cv.FocusY} {
		if f != nil && (*f < 0 || *f > 100) {
			return errors.New("a focus is 0 to 100")
		}
	}
	return nil
}

// coverAt is the task or list a cover is for, with the cover it has and, for a task, whether its list has one.
type coverAt struct {
	id         uuid.UUID
	item       ItemOut
	cover      *pb.TaskCover
	underCover bool
}

func (t *toolset) coverTarget(ctx context.Context, c Caller, lists *listBook, cv CoverIn) (coverAt, error) {
	coverOf := func(id uuid.UUID) (*pb.TaskCover, error) {
		rows, err := t.q.AssistantUndoLists(ctx, q.AssistantUndoListsParams{WorkspaceID: pgUUID(c.WorkspaceID), Ids: []pgtype.UUID{pgUUID(id)}})
		if err != nil {
			return nil, broken{fmt.Errorf("list: %w", err)}
		}
		for _, r := range rows {
			if r.ID.Bytes == id {
				l, err := entity.ListToPB(r)
				if err != nil {
					return nil, broken{err}
				}
				return l.Cover, nil
			}
		}
		return nil, nil
	}
	if cv.List != "" {
		l, err := lists.find(cv.List)
		if err != nil {
			return coverAt{}, err
		}
		cover, err := coverOf(l.ID)
		return coverAt{id: l.ID, item: listOutOf(l), cover: cover}, err
	}
	id, err := uuid.Parse(strings.TrimSpace(cv.Task))
	if err != nil {
		return coverAt{}, noTask(cv.Task)
	}
	rows, err := t.q.AssistantTasksByIDs(ctx, q.AssistantTasksByIDsParams{WorkspaceID: pgUUID(c.WorkspaceID), Ids: []pgtype.UUID{pgUUID(id)}})
	if err != nil {
		return coverAt{}, broken{fmt.Errorf("task: %w", err)}
	}
	if len(rows) == 0 {
		return coverAt{}, noTask(cv.Task)
	}
	tk, err := entity.TaskToPB(rows[0].Task)
	if err != nil {
		return coverAt{}, broken{err}
	}
	if tk.DeletedAt != nil {
		return coverAt{}, errInTrash
	}
	under, err := coverOf(rows[0].Task.ListID.Bytes)
	return coverAt{id: id, item: ItemOut{Kind: "task", ID: tk.Id, Name: tk.Title}, cover: tk.Cover, underCover: under != nil}, err
}

// nextCover is the cover cv makes of at's, and where to tell Unsplash of a new photo.
func (t *toolset) nextCover(ctx context.Context, c Caller, cv CoverIn, at coverAt) (next *pb.TaskCover, track string, err error) {
	switch {
	case cv.UseList:
		if !at.underCover {
			return nil, "", errors.New("its list has no cover")
		}
		return nil, "", nil
	case cv.Remove:
		if at.underCover { // it hides its list's (the web's task.removeCover)
			return &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_NONE}, "", nil
		}
		return nil, "", nil
	case cv.Photo == "":
		if at.cover.GetSource() != pb.CoverSource_COVER_SOURCE_UNSPLASH {
			return nil, "", errors.New("it has no cover of its own: give a photo")
		}
		next = proto.CloneOf(at.cover)
	default:
		id, err := photoID(cv.Photo)
		if err != nil {
			return nil, "", err
		}
		if err := t.allowCover(c, coverUseRule); err != nil {
			return nil, "", err
		}
		p, err := t.d.Covers.Photo(ctx, id)
		if err != nil {
			return nil, "", coverError(err)
		}
		next = &pb.TaskCover{Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: p.Raw, Color: p.Color, FocusX: 50, FocusY: 50, PhotoId: p.ID,
			AuthorName: p.AuthorName, AuthorUsername: p.AuthorUsername}
		track = p.DownloadLocation
	}
	if cv.FocusX != nil {
		next.FocusX = uint32(*cv.FocusX)
	}
	if cv.FocusY != nil {
		next.FocusY = uint32(*cv.FocusY)
	}
	return next, track, nil
}
