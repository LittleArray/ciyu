package core

import (
	"math"
	"testing"
)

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
		fed := progress
		res := Answer(AnswerRequest{WordID: "a", Progress: progress, Wrong: wrong, Correct: true, Now: now, Today: today})
		previousSeen := 0
		if len(fed) == 1 {
			previousSeen = fed[0].SeenCount
		}
		progress = []Progress{res.Progress}

		// S1：首次答对只排 12 小时确认，不直接进 1 天档。
		if previousSeen == 0 {
			if got := (res.Progress.DueAt - now) / Minute; got != FirstCorrectDelay/Minute {
				t.Fatalf("step %d first correct should confirm after %d min, got %d",
					i, FirstCorrectDelay/Minute, got)
			}
			if res.Progress.IntervalDays != Intervals[0] {
				t.Fatalf("step %d stage interval should stay %d, got %d", i, Intervals[0], res.Progress.IntervalDays)
			}
			continue
		}

		// S2：间隔按该词正确率缩放。ease 用的是作答前的历史（seen<3 时保持中性），
		// 与 core/diagnose.go 的 EaseFor 同一口径。
		prevSeen, prevCorrect := fed[0].SeenCount, fed[0].CorrectCount
		prevAcc := 1.0
		if prevSeen > 0 {
			prevAcc = float64(prevCorrect) / float64(prevSeen)
		}
		wantEase := EaseFor(prevAcc, prevSeen)
		// 第 i 次答对把 stage 推到 i（封顶 5），间隔取 Intervals[stage-1]。
		base := Intervals[max(0, min(i-1, len(Intervals)-1))]
		want := int(math.Round(float64(base) * wantEase))
		if want < 1 {
			want = 1
		}
		if res.Progress.IntervalDays != want {
			t.Fatalf("step %d interval %d, want %d (base %d ease %.2f)",
				i, res.Progress.IntervalDays, want, base, wantEase)
		}
		if i == 5 && !res.Mastered {
			t.Fatal("not mastered at step 5")
		}
	}
}

// S3：错过的词不靠单次答对升格为已掌握，必须连对 4 次。
func TestMasteryGuardForMissedWords(t *testing.T) {
	now := int64(3_000_000)
	today := "2026-12-04"
	// 先错 3 次，再来一串答对。
	var progress []Progress
	for i := 0; i < 3; i++ {
		res := Answer(AnswerRequest{WordID: "a", Progress: progress, Wrong: nil, Correct: false, Now: now, Today: today})
		progress = []Progress{res.Progress}
	}
	for step := 1; step <= 6; step++ {
		res := Answer(AnswerRequest{WordID: "a", Progress: progress, Wrong: nil, Correct: true, Now: now, Today: today})
		progress = []Progress{res.Progress}
		if res.Progress.Stage >= 5 && res.Progress.Streak < 4 && res.Progress.Mastered {
			t.Fatalf("错 3 次的词在连对 %d 次时被置为已掌握", step)
		}
	}
	if !progress[0].Mastered {
		t.Fatal("连对 6 次后应已掌握")
	}
}

// 没怎么错过（wrong<3）的词，达到最后一级即可置为已掌握。
func TestMasteryForCleanWords(t *testing.T) {
	now := int64(3_000_000)
	var progress []Progress
	for i := 0; i < 5; i++ {
		res := Answer(AnswerRequest{WordID: "b", Progress: progress, Correct: true, Now: now, Today: "2026-12-04"})
		progress = []Progress{res.Progress}
	}
	if !progress[0].Mastered {
		t.Fatal("无错记录的词在到达最后一级时应已掌握")
	}
}

// S1：首次答对只排 12 小时确认，通过后才进入常规间隔档。
func TestFirstCorrectSchedule(t *testing.T) {
	now := int64(3_000_000)
	first := Answer(AnswerRequest{WordID: "x", Progress: nil, Correct: true, Now: now, Today: "2026-12-04"})
	if got := (first.Progress.DueAt - now) / Minute; got != FirstCorrectDelay/Minute {
		t.Fatalf("首次答对应排 %d 分钟，实际 %d", FirstCorrectDelay/Minute, got)
	}
	second := Answer(AnswerRequest{
		WordID: "x", Progress: []Progress{first.Progress}, Correct: true,
		Now: now, Today: "2026-12-05",
	})
	if second.Progress.IntervalDays != Intervals[1] {
		t.Fatalf("第二次答对应进入 %d 天档，实际 %d", Intervals[1], second.Progress.IntervalDays)
	}
}

// S2：同样到达第 4 档，反复错的词间隔要明显短于全对的词。
func TestEaseSlowsDownWeakWords(t *testing.T) {
	strong := Progress{WordID: "s", SeenCount: 4, CorrectCount: 4, Stage: 3}
	weak := Progress{WordID: "w", SeenCount: 4, CorrectCount: 1, WrongCount: 3, Stage: 3}
	strongInterval := scaledInterval(4, strong)
	weakInterval := scaledInterval(4, weak)
	if weakInterval >= strongInterval {
		t.Fatalf("错得多的词间隔应更短：strong=%d weak=%d", strongInterval, weakInterval)
	}
	if strongInterval != int(math.Round(float64(Intervals[3])*1.5)) {
		t.Fatalf("全对时应按 ease 上限 1.5 延长到 %d，实际 %d",
			int(math.Round(float64(Intervals[3])*1.5)), strongInterval)
	}
}
