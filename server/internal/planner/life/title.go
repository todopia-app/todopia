package life

// Title is what a record is called where the changes of an assistant are listed: a habit's or a book's name, a pin's
// words; of a journal page only its day. "" for what has no name of its own.
func Title(collection, key, data string) string {
	o := ParseObject(data)
	switch collection {
	case Habits, Spends, Budgets, Moves:
		return o.Text("name", "")
	case Accounts:
		return orKind(o)
	case Books:
		return o.Text("title", "")
	case Board:
		if s := o.Text("words", ""); s != "" {
			return s
		}
		return o.Text("cap", "")
	case Journal:
		return key
	case Doc:
		if key == "trip" {
			return o.Text("t", "")
		}
	}
	return ""
}

// orKind is an account's name, or its kind while it has none.
func orKind(o Object) string {
	if s := o.Text("name", ""); s != "" {
		return s
	}
	return o.oneOf("kind", "card", Kinds...)
}
