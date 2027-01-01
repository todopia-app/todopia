-- name: GetUserSettings :one
SELECT * FROM user_settings WHERE id = $1;

-- name: InsertUserSettings :exec
INSERT INTO user_settings (id, workspace_id, user_id, week_start, time_format, default_duration_min, title_case, hide_completed, completion_sound, created_at, updated_at,
    timezone, default_reminders_timed, default_reminders_all_day, highlight_weekends, celebrations_off, day_progress_today_only, motto, motto_hidden, hide_notes,
    theme, theme_light, theme_dark, cursor_size, sidebar_covers, hide_completed_subtasks, app_icon, mascot_off, mascot_sounds_off, mascot_lighting,
    night_hidden, night_start_min, night_end_min,
    weather, weather_place, weather_lat, weather_lon, temperature_unit, onboarding_pending, done_keeps_date, delete_needs_mod, weekly_report_off,
    pinned_goal_id, stronger_grid, pinned_goal_ids, tab_navigation_off, lifetime_offer_seen, nav_hidden, language, assistants_money, assistants_journal, life_pages)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52);

-- name: UpdateUserSettings :exec
UPDATE user_settings SET
    week_start                = $2,
    time_format               = $3,
    default_duration_min      = $4,
    title_case                = $5,
    hide_completed            = $6,
    completion_sound          = $7,
    updated_at                = $8,
    timezone                  = $9,
    default_reminders_timed   = $10,
    default_reminders_all_day = $11,
    highlight_weekends        = $12,
    celebrations_off          = $13,
    day_progress_today_only    = $14,
    motto                      = $15,
    motto_hidden               = $16,
    hide_notes                 = $17,
    theme                      = $18,
    theme_light                = $19,
    theme_dark                 = $20,
    cursor_size                = $21,
    sidebar_covers             = $22,
    hide_completed_subtasks    = $23,
    app_icon                   = $24,
    mascot_off                 = $25,
    mascot_sounds_off          = $26,
    mascot_lighting            = $27,
    night_hidden               = $28,
    night_start_min            = $29,
    night_end_min              = $30,
    weather                    = $31,
    weather_place              = $32,
    weather_lat                = $33,
    weather_lon                = $34,
    temperature_unit           = $35,
    onboarding_pending            = $36,
    done_keeps_date            = $37,
    delete_needs_mod           = $38,
    weekly_report_off          = $39,
    pinned_goal_id             = $40,
    stronger_grid              = $41,
    pinned_goal_ids            = $42,
    tab_navigation_off         = $43,
    lifetime_offer_seen        = $44,
    nav_hidden                 = $45,
    language                   = $46,
    assistants_money           = $47,
    assistants_journal         = $48,
    life_pages                 = $49
WHERE id = $1;

-- name: UserSettingsByWorkspace :many
SELECT * FROM user_settings WHERE workspace_id = $1 ORDER BY id;

-- name: DevShowCompleted :execrows
-- Dev tool (worker dev-session --show-completed): turn a user's "hide completed tasks" off, e2e's
-- baseline. No change row: run it before a client bootstraps.
UPDATE user_settings SET hide_completed = false
WHERE workspace_id = @workspace_id AND user_id = @user_id;
