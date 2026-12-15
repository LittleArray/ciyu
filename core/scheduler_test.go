package core

import "testing"

func p(id string, due int64, daily int, today string) Progress {
	return Progress{WordID: id, DueAt: due, DailyCount: daily, DailyDay: today, Stage: 1, IntervalDays: 1}
}

func TestWrongCooldownAndDailyCap(t *testing.T) {
	now := int64(1_000_000)
	today := "2026-12-04"
	words := []Word{{ID: "a", Rank: 1}, {ID: "b", Rank: 2}, {ID: "c", Rank: 3}}
	res := Answer(AnswerRequest{WordID: "a", Correct: false, Now: now, Today: today})
	if res.Progress.DueAt != now+WrongCooldown {
		t.Fatalf("cooldown = %d", res.Progress.DueAt)
	}
	sel := Select(SelectRequest{Words: words, Progress: []Progress{res.Progress}, Wrong: []Wrong{*res.Wrong}, Goal: 3, Now: now, Today: today, Seed: 1})
	for _, id := range sel.IDs {
		if id == "a" {
			t.Fatal("wrong word appeared during cooldown")
		}
	}
	// after cooldown, wrong words ignore the 2/day cap
	res2 := Answer(AnswerRequest{WordID: "a", Progress: []Progress{p("a", now-WrongCooldown, 9, today)}, Wrong: []Wrong{{WordID: "a", WrongCount: 3}}, Correct: false, Now: now, Today: today})
	res2.Progress.DueAt = now - 1
	sel2 := Select(SelectRequest{Words: words, Progress: []Progress{res2.Progress}, Wrong: []Wrong{*res2.Wrong}, Goal: 3, Now: now, Today: today, Seed: 1})
	found := false
	for _, id := range sel2.IDs {
		if id == "a" {
			found = true
		}
	}
	if !found {
		t.Fatal("wrong word should ignore daily cap")
	}
}

func TestTwoCorrectsEndsReinforcement(t *testing.T) {
	now := int64(2_000_000)
	today := "2026-12-04"
	one := Progress{WordID: "a", DueAt: now - 1, DailyCount: 1, DailyDay: today}
	wrong := Wrong{WordID: "a", WrongCount: 1, CorrectStreak: 0}
	first := Answer(AnswerRequest{WordID: "a", Progress: []Progress{one}, Wrong: []Wrong{wrong}, Correct: true, Now: now, Today: today})
	if first.Progress.DueAt != now+WrongCooldown {
		t.Fatalf("first correct due = %d", first.Progress.DueAt)
	}
	second := Answer(AnswerRequest{WordID: "a", Progress: []Progress{first.Progress}, Wrong: []Wrong{*first.Wrong}, Correct: true, Now: now + 1, Today: today})
	if second.Wrong == nil || second.Wrong.ReinforcedDay != today {
		t.Fatalf("not reinforced: %#v", second.Wrong)
	}
	if second.Progress.DueAt <= now+WrongCooldown {
		t.Fatal("second correct should schedule normal interval")
	}
}

func TestIntervals(t *testing.T) {
	now := int64(3_000_000)
	today := "2026-12-04"
	var progress []Progress
	var wrong []Wrong
	for i := 1; i <= 5; i++ {
		res := Answer(AnswerRequest{WordID: "a", Progress: progress, Wrong: wrong, Correct: true, Now: now, Today: today})
		progress = []Progress{res.Progress}
		if res.Progress.IntervalDays != Intervals[i-1] {
			t.Fatalf("step %d interval %d", i, res.Progress.IntervalDays)
		}
		if i == 5 && !res.Mastered {
			t.Fatal("not mastered at step 5")
		}
	}
}
