package com.todopia.seed

import com.squareup.wire.FieldMask
import com.squareup.wire.Instant
import com.todopia.core.Ids
import com.todopia.sync.StoreReader
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import todopia.sync.v1.CoverSource
import todopia.sync.v1.EntityKind
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.ScheduleKind
import todopia.sync.v1.Task
import todopia.sync.v1.TaskCover
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.UserSettings

/**
 * The store screenshots' account (docs/android/release-checklist.md, Play listing): the landing demo's week
 * (`web/src/app/demo/seed.ts`, ADR 0042) on a real account, so the phone shows what the web demo shows — a working
 * person's week around [today], yesterday done, Work / Home / Health / Family & friends, photo covers and subtasks —
 * and, with [theme], the theme the screenshots are taken in.
 *
 * [plan] is pure and top-up only, like [Dataset]: lists are found by name, tasks by list and title; what exists is left
 * alone, except the settings, which get [theme] and the demo's motto when they differ. Run twice, the second plan is
 * empty. Never the smoke account: the runner takes `TP_SEED_DATASET=showcase` with its own account.
 */
class Showcase(
    private val today: LocalDate,
    private val zone: ZoneId,
    private val now: java.time.Instant,
    private val theme: String = "",
    private val ids: () -> String = Ids::uuidv7
) {
    /** A task of the story: its list, title, notes, priority, subtasks (title, done) and cover. */
    data class Seed(
        val list: String,
        val title: String,
        val notes: String,
        val priority: Int = 0,
        val subtasks: List<Pair<String, Boolean>> = emptyList(),
        val cover: TaskCover? = null,
        val note: Boolean = false
    )

    /** A timed task on today + [day], "HH:MM" to "HH:MM". */
    data class Timed(val day: Int, val from: String, val to: String, val seed: Seed)

    /** An all-day task on today + [from] .. today + [to]. */
    data class AllDay(val from: Int, val to: Int, val seed: Seed)

    fun plan(store: StoreReader): List<Mutation> {
        val out = ArrayList<Mutation>()
        val lists = planLists(store, out)
        val live = store.tasks.values.filter { it.deleted_at == null }
        val have = live.map { it.list_id to it.title }.toHashSet()
        var key = 0
        fun add(s: Seed, scheduled: (Task) -> Task, done: Boolean) {
            val listId = lists.getValue(s.list)
            if ((listId to s.title) in have) return
            val id = ids()
            val status = when {
                s.note -> TaskStatus.TASK_STATUS_NOTE
                done -> TaskStatus.TASK_STATUS_DONE
                else -> TaskStatus.TASK_STATUS_TODO
            }
            val base = Task(
                id = id,
                list_id = listId,
                title = s.title,
                description_md = s.notes,
                status = status,
                priority = s.priority,
                sort_key = sortKey(key++),
                schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE,
                cover = s.cover
            )
            out += create(if (s.note) base else scheduled(base))
            for ((title, subDone) in s.subtasks) {
                out += create(
                    Task(
                        id = ids(),
                        list_id = listId,
                        parent_task_id = id,
                        title = title,
                        status = if (subDone || done) TaskStatus.TASK_STATUS_DONE else TaskStatus.TASK_STATUS_TODO,
                        sort_key = sortKey(key++),
                        schedule_kind = ScheduleKind.SCHEDULE_KIND_NONE
                    )
                )
            }
        }
        for (t in timed()) {
            val start = at(t.day, t.from)
            val end = at(t.day, t.to)
            add(t.seed, { it.timed(start, end) }, !end.isAfter(now))
        }
        for (a in ALL_DAY) {
            add(a.seed, { it.allDay(today.plusDays(a.from.toLong()), today.plusDays(a.to.toLong())) }, false)
        }
        for (s in LOOSE) add(s, { it }, false)
        planSettings(store, out)
        return out
    }

    /** The story's timed tasks and, for the days of this week (from Monday) outside the story, a plain day each. */
    internal fun timed(): List<Timed> {
        val monday = -(today.dayOfWeek.value - 1)
        val filled = (monday until monday + DAYS_IN_WEEK)
            .filter { it < STORY_FROM || it > STORY_TO }
            .flatMap { d -> fillOf(today.plusDays(d.toLong())).map { it.copy(day = d) } }
        return TIMED + filled
    }

    private fun planLists(store: StoreReader, out: MutableList<Mutation>): Map<String, String> {
        val live = store.lists.values.filter { it.deleted_at == null }
        val ids = HashMap<String, String>()
        ids[INBOX] = live.first { it.kind == ListKind.LIST_KIND_INBOX }.id
        LISTS.forEachIndexed { i, (name, color) ->
            val found = live.firstOrNull {
                it.kind == ListKind.LIST_KIND_CUSTOM && it.name == name &&
                    it.parent_id.isEmpty()
            }
            if (found != null) {
                ids[name] = found.id
                return@forEachIndexed
            }
            val id = ids()
            ids[name] = id
            out += Mutation(
                client_mut_id = ids(),
                entity = EntityKind.ENTITY_KIND_LIST,
                id = id,
                op = Op.OP_CREATE,
                mask = FieldMask(listOf("parent_id", "name", "color", "emoji", "sort_key", "kind")),
                list = PbList(
                    id = id,
                    name = name,
                    color = color,
                    sort_key = "S${i + 1}V",
                    kind = ListKind.LIST_KIND_CUSTOM
                )
            )
        }
        return ids
    }

    private fun planSettings(store: StoreReader, out: MutableList<Mutation>) {
        val row = store.settings ?: return
        val paths = buildList {
            if (row.theme != theme) add("theme")
            if (row.motto != MOTTO) add("motto")
            if (row.week_start != 1) add("week_start")
        }
        if (paths.isEmpty()) return
        out += Mutation(
            client_mut_id = ids(),
            entity = EntityKind.ENTITY_KIND_USER_SETTINGS,
            id = row.id,
            op = Op.OP_UPDATE,
            mask = FieldMask(paths),
            user_settings = UserSettings(id = row.id, theme = theme, motto = MOTTO, week_start = 1)
        )
    }

    private fun at(day: Int, hhmm: String): java.time.Instant =
        today.plusDays(day.toLong()).atTime(LocalTime.parse(hhmm)).atZone(zone).toInstant()

    private fun Task.timed(start: java.time.Instant, end: java.time.Instant) = copy(
        schedule_kind = ScheduleKind.SCHEDULE_KIND_TIMED,
        start_at = Instant.ofEpochMilli(start.toEpochMilli()),
        end_at = Instant.ofEpochMilli(end.toEpochMilli()),
        tz = zone.id
    )

    private fun Task.allDay(from: LocalDate, to: LocalDate) =
        copy(schedule_kind = ScheduleKind.SCHEDULE_KIND_ALL_DAY, start_date = from.toString(), end_date = to.toString())

    private fun create(task: Task) = Mutation(
        client_mut_id = ids(),
        entity = EntityKind.ENTITY_KIND_TASK,
        id = task.id,
        op = Op.OP_CREATE,
        mask = FieldMask(Dataset.TASK_FIELDS),
        task = task
    )

    companion object {
        const val INBOX = "Inbox"
        const val MOTTO = "Small steps, every day."
        private const val STORY_FROM = -1
        private const val STORY_TO = 4
        private const val DAYS_IN_WEEK = 7

        /** Sort keys in story order; never ending in `0` (the server's rule). */
        internal fun sortKey(n: Int): String = "S${n.toString().padStart(4, '0')}V"

        private fun photo(id: String, path: String, ixid: String, color: String, name: String, user: String) =
            TaskCover(
                source = CoverSource.COVER_SOURCE_UNSPLASH,
                ref = "https://images.unsplash.com/$path?ixid=$ixid&ixlib=rb-4.1.0",
                color = color,
                focus_x = 50,
                focus_y = 50,
                photo_id = id,
                author_name = name,
                author_username = user
            )

        // The web demo's photos (web/src/app/demo/seed.ts), hotlinked as the cover picker does.
        private val MARKET = photo(
            "Zaiuy5dKeCk",
            "photo-1591586116988-62fe65164f8d",
            "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8ZmFybWVycyUyMG1hcmtldCUyMHZlZ2V0YWJsZXN8ZW58MXwwfHx8MTc5NTUxNTM4M3ww",
            "#f3f3c0",
            "Shelley Pauls",
            "shelleypauls"
        )
        private val FOREST = photo(
            "EWzWAuS1WYs",
            "photo-1609625743823-f4960243e496",
            "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8Zm9yZXN0JTIwd2Fsa3xlbnwxfDB8fHwxNzk1NTE1MzgzfDA",
            "#40400c",
            "Jan Huber",
            "jan_huber"
        )
        private val DINNER = photo(
            "fb0_wj2MZk4",
            "photo-1536392706976-e486e2ba97af",
            "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8ZGlubmVyJTIwZnJpZW5kcyUyMHRhYmxlfGVufDF8MHx8fDE3OTU1MTUzODZ8MA",
            "#260c0c",
            "M F",
            "mfe1"
        )
        private val LISBON = photo(
            "ljhCEaHYWJ8",
            "photo-1585208798174-6cedd86e019a",
            "M3wxMTM3NDMwfDB8MXxzZWFyY2h8MXx8bGlzYm9ufGVufDF8MHx8fDE3OTU1MTUzODd8MA",
            "#d9d9d9",
            "Aayush Gupta",
            "aayush_gupta"
        )
        private val SHOES = photo(
            "XiZ7pRvCzro",
            "photo-1571008887538-b36bb32f4571",
            "M3wxMTM3NDMwfDB8MXxzZWFyY2h8Mnx8cnVubmluZyUyMHNob2VzfGVufDF8MHx8fDE3OTU1MTUzODd8MA",
            "#8ca6a6",
            "sporlab",
            "sporlab"
        )

        val LISTS = listOf("Work" to "blue", "Home" to "orange", "Health" to "green", "Family & friends" to "pink")

        private fun t(day: Int, from: String, to: String, seed: Seed) = Timed(day, from, to, seed)

        val TIMED = listOf(
            t(-1, "09:00", "09:45", Seed("Work", "Weekly planning", "Three outcomes for the week, not thirty tasks.")),
            t(
                -1,
                "10:30",
                "12:00",
                Seed("Work", "Client meeting", "Bring the **signed proposal** and two printed copies.", 2)
            ),
            t(-1, "18:00", "19:00", Seed("Health", "Gym", "Legs day. 4 × 8 squats.")),
            t(0, "09:00", "10:00", Seed("Work", "Team meeting", "Wins, blockers, one decision. *Keep it to an hour.*")),
            t(
                0,
                "10:30",
                "12:00",
                Seed(
                    "Work",
                    "Prepare the presentation",
                    "Ten slides at most. Start with the **one number** that matters.",
                    3,
                    listOf("Outline" to true, "Slides" to false, "Rehearse once" to false)
                )
            ),
            t(
                0,
                "12:30",
                "13:45",
                Seed(
                    "Family & friends",
                    "Lunch with Anna",
                    "The ramen place on 5th. She's buying this time.",
                    cover = DINNER
                )
            ),
            t(
                0,
                "14:00",
                "15:00",
                Seed("Work", "Send the weekly report", "Numbers first, then the three highlights.", 2)
            ),
            t(
                0,
                "17:30",
                "18:15",
                Seed(
                    "Home",
                    "Groceries",
                    "On the way home. **Don't forget** the coffee.",
                    subtasks = listOf("Milk" to false, "Eggs" to true, "Bread" to false, "Coffee" to false)
                )
            ),
            t(0, "19:00", "20:00", Seed("Health", "Yoga", "Slow flow. Mat is in the car.")),
            t(1, "10:00", "12:30", Seed("Work", "Focus time: quarterly plan", "Phone off, notifications off.", 2)),
            t(1, "12:45", "14:30", Seed("Health", "Long walk", "The forest trail, no headphones.", cover = FOREST)),
            t(1, "15:00", "15:45", Seed("Health", "Dentist", "Dr. Lee, 2nd floor. Bring the insurance card.")),
            t(
                1,
                "19:00",
                "21:00",
                Seed(
                    "Family & friends",
                    "Dinner with friends",
                    "Six of us. Ask everyone for **one** good thing from this month.",
                    subtasks = listOf("Book a table" to true, "Buy flowers" to false)
                )
            ),
            t(2, "09:30", "11:00", Seed("Work", "Project review", "What shipped, what slipped, what's next.", 2)),
            t(
                2,
                "13:15",
                "14:45",
                Seed(
                    "Home",
                    "Farmers market",
                    "Tomatoes, herbs, sourdough. Bring **two bags**.",
                    subtasks = listOf("Tomatoes" to false, "Basil" to false, "Sourdough" to false),
                    cover = MARKET
                )
            ),
            t(2, "17:00", "17:30", Seed("Family & friends", "Call grandma", "Ask how the garden is doing.")),
            t(2, "19:30", "21:30", Seed("Family & friends", "Movie night", "*Past Lives*. Popcorn's on me.")),
            t(
                3,
                "10:00",
                "11:00",
                Seed("Home", "Fix the kitchen tap", "Washer size 1/2 inch. Turn the water off first.")
            ),
            t(3, "18:00", "19:00", Seed("Health", "Run 5 km", "Easy pace, *under 30 minutes*. River loop.")),
            t(4, "11:00", "12:30", Seed("Home", "Clean the house", "Kitchen and bathroom first, then the rest.")),
            t(4, "16:00", "16:45", Seed("Work", "Plan next week", "Look back first: what moved, what didn't."))
        )

        private val WEEKDAY_FILL = listOf(
            listOf(
                t(0, "09:00", "09:30", Seed("Work", "Inbox zero", "Answer, archive, or **turn it into a task**.")),
                t(0, "11:00", "12:00", Seed("Work", "Design review", "Three screens, one decision each.")),
                t(0, "18:30", "19:30", Seed("Health", "Swim", "20 lengths, *easy pace*."))
            ),
            listOf(
                t(0, "10:00", "10:30", Seed("Work", "1:1 with Sam", "Ask what's **blocking** them.")),
                t(0, "14:00", "15:30", Seed("Work", "Write the newsletter", "One story, one link, one ask.")),
                t(0, "17:30", "18:00", Seed("Home", "Pick up the dry cleaning", "The ticket is in the wallet."))
            ),
            listOf(
                t(0, "09:30", "10:30", Seed("Work", "Budget review", "Compare with **last month** first.", 2)),
                t(
                    0,
                    "13:00",
                    "14:00",
                    Seed("Family & friends", "Coffee with Leo", "He's back from Japan. *Ask for photos.*")
                ),
                t(0, "20:00", "20:30", Seed("Health", "Stretching", "Back and hips, ten minutes each."))
            )
        )
        private val WEEKEND_FILL = listOf(
            listOf(
                t(0, "09:00", "10:00", Seed("Health", "Pilates", "Bring **water** and a towel.")),
                t(
                    0,
                    "11:00",
                    "12:30",
                    Seed("Family & friends", "Brunch with the family", "Pancakes. Dad's turn to cook.")
                ),
                t(0, "16:00", "17:30", Seed("Home", "Read in the park", "The bench by the pond."))
            ),
            listOf(
                t(0, "09:00", "09:15", Seed("Home", "Water the plants", "The ficus needs **less** water.")),
                t(0, "10:00", "12:00", Seed("Health", "Bike ride", "The river loop, *30 km*.")),
                t(0, "19:00", "21:00", Seed("Family & friends", "Board games night", "Our place. Snacks are on us."))
            )
        )

        /** A plain day for a day of the week outside the story: by weekday, as the web demo picks it. */
        internal fun fillOf(date: LocalDate): List<Timed> = when (date.dayOfWeek) {
            DayOfWeek.SATURDAY -> WEEKEND_FILL[0]
            DayOfWeek.SUNDAY -> WEEKEND_FILL[1]
            else -> WEEKDAY_FILL[(date.dayOfWeek.value - 1) % WEEKDAY_FILL.size]
        }

        val ALL_DAY = listOf(
            AllDay(1, 1, Seed("Family & friends", "Mom's birthday", "Call in the morning, she wakes up early.")),
            AllDay(2, 2, Seed("Home", "Pay the rent", "Due today. **Set up autopay** while you're there.", 3))
        )

        val LOOSE = listOf(
            Seed(INBOX, "Renew the passport", "Expires in March. Photos first."),
            Seed(INBOX, "Book flights to Lisbon", "Early May, **window seat**.", cover = LISBON),
            Seed(INBOX, "Read 20 pages", "Chapter 3 next."),
            Seed(INBOX, "Call the bank", "Ask about the card limit."),
            Seed("Work", "Reply to Anna's email", "Short and kind: yes to Thursday.", 2),
            Seed("Work", "Expense report", "Receipts are in the blue folder."),
            Seed("Work", "Update my CV", "Add the last project and the new course."),
            Seed("Home", "Laundry", "Whites on 40°."),
            Seed("Home", "Order a new lamp", "Warm light for the living room."),
            Seed("Health", "Buy running shoes", "Half a size up. Try them in the afternoon.", cover = SHOES),
            Seed("Health", "Meal prep for the week", "Rice, roasted vegetables, chickpeas."),
            Seed("Health", "Book a blood test", "Fasting, morning slot."),
            Seed(
                "Family & friends",
                "Gift for Mom",
                "Something for the garden.",
                2,
                listOf("Ask Dad for ideas" to true, "Order by Friday" to false)
            ),
            Seed("Family & friends", "Plan the weekend trip", "Somewhere by the sea, two nights."),
            Seed(
                "Family & friends",
                "Lisbon ideas",
                "## Lisbon\n\n- Tram 28 early, before the crowds\n- Pastéis de Belém\n- Sunset at Miradouro da Senhora do Monte",
                note = true
            )
        )
    }
}
