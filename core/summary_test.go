package core

import "testing"

func TestSummary(t *testing.T) {
	req := SummaryRequest{
		Total:    100,
		Today:    "2026-12-05",
		Progress: []Progress{{SeenCount: 2, CorrectCount: 3, WrongCount: 1}, {SeenCount: 1, Mastered: true}},
		Wrong:    []Wrong{{WrongCount: 2}, {WrongCount: 1, Mastered: true}},
		Daily:    []Daily{{Day: "2026-12-03", Count: 2}, {Day: "2026-12-04", Count: 1}, {Day: "2026-12-05", Count: 3}},
	}
	got := Summarize(req)
	if got.Learned != 2 || got.Mastered != 1 || got.WrongReview != 1 || got.WrongEvents != 3 {
		t.Fatalf("%#v", got)
	}
	if got.Accuracy == nil || *got.Accuracy != 75 {
		t.Fatalf("accuracy %#v", got.Accuracy)
	}
	if got.TodayCount != 3 || got.ActiveDays != 3 || got.Streak != 3 {
		t.Fatalf("%#v", got)
	}
	if len(got.Week) != 7 || !got.Week[6].Today {
		t.Fatalf("week %#v", got.Week)
	}
}
