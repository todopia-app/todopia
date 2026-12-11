// Package weekly is the weekly report e-mail (spec 2026-12-11-retention-email-design.md, Part 2). Its pure part
// (week.go, stats.go, template.go) says which week a report covers, when a user is due for it, which zone it speaks
// in, the numbers of the week and the mail; Loop (loop.go) reads the candidates and the rows from the database and
// sends each due report once.
package weekly
