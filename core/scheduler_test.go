package core

import (
	"math"
	"testing"
	"time"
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

func quotaWords(n int) []Word {
	out := make([]Word, n)
	for i := range out {
		out[i] = Word{ID: "w" + itoa(i), Word: "w" + itoa(i), Meaning: "m", Rank: i + 1}
	}
	return out
}

// quotaDueProgress builds n already-due review rows.
func quotaDueProgress(n int, now int64) []Progress {
	out := make([]Progress, n)
	for i := range out {
		out[i] = Progress{
			WordID: "w" + itoa(i), SeenCount: 2, CorrectCount: 2,
			Stage: 2, IntervalDays: 2, DueAt: now - Day,
		}
	}
	return out
}

// S4：不传配额时回退到旧的 40% 逻辑，老调用方行为不变。
// 这里没有复习词可排，余量全部给新词，因此新词应占满一轮。
func TestQuotaFallback(t *testing.T) {
	s := Select(SelectRequest{Words: quotaWords(200), Goal: 20, Now: 1, Today: "d", Seed: 1})
	if len(s.IDs) != 20 {
		t.Fatalf("无复习词时应凑满 20 个新词，got %d", len(s.IDs))
	}
	if s.NewCount != 20 {
		t.Fatalf("无复习词时应全部是新词，got %d", s.NewCount)
	}
}

// S4/S5：诊断给出的配额要真正约束取词，而不只是回显字段。
func TestQuotaDrivesActualSelection(t *testing.T) {
	now := int64(1_000_000)
	words := quotaWords(100)
	progress := quotaDueProgress(40, now)

	low := Select(SelectRequest{Words: words, Progress: progress, Goal: 20, Now: now, Today: "d",
		Seed: 1, ReviewQuota: 5, NewQuota: 15})
	if low.ReviewCount > 5 {
		t.Fatalf("复习配额 5 时实际复习了 %d 个", low.ReviewCount)
	}
	if low.NewCount > 15 {
		t.Fatalf("新词配额 15 时实际学了 %d 个", low.NewCount)
	}

	high := Select(SelectRequest{Words: words, Progress: progress, Goal: 20, Now: now, Today: "d",
		Seed: 1, ReviewQuota: 14, NewQuota: 6})
	if high.ReviewCount <= low.ReviewCount {
		t.Fatalf("高复习配额应取更多复习词：low=%d high=%d", low.ReviewCount, high.ReviewCount)
	}
	if high.NewCount > 6 {
		t.Fatalf("新词配额 6 时实际学了 %d 个", high.NewCount)
	}
}

// 配额加起来超过 goal 时不得超出本轮长度。
func TestQuotaClampedToGoal(t *testing.T) {
	now := int64(1_000_000)
	s := Select(SelectRequest{Words: quotaWords(200), Progress: quotaDueProgress(50, now),
		Goal: 10, Now: now, Today: "d", Seed: 1, ReviewQuota: 50, NewQuota: 50})
	if len(s.IDs) != 10 {
		t.Fatalf("本轮应正好 10 个，got %d", len(s.IDs))
	}
}

// 新词不够时，余量应回到复习，而不是让本轮变短。
func TestQuotaSpareGoesToReview(t *testing.T) {
	now := int64(1_000_000)
	words := quotaWords(10)              // 只有 10 个词
	progress := quotaDueProgress(8, now) // 其中 8 个已学，仅 2 个新词
	s := Select(SelectRequest{Words: words, Progress: progress, Goal: 10, Now: now, Today: "d",
		Seed: 1, ReviewQuota: 3, NewQuota: 7})
	if len(s.IDs) != 10 {
		t.Fatalf("应凑满 10 个，got %d", len(s.IDs))
	}
	if s.NewCount > 2 {
		t.Fatalf("新词最多 2 个，got %d", s.NewCount)
	}
}

// wasm 宿主的 time.Local 是 UTC，Today 留空时若按 UTC 取日期，
// 东八区 00:00–08:00 的作答会记到前一天。UTCOffset 必须能纠正这一点。
func TestTodayFollowsCallerOffset(t *testing.T) {
	// 2026-12-16 07:00 +08:00 == 2026-12-15 23:00 UTC
	now := time.Date(2026, 12, 15, 23, 0, 0, 0, time.UTC).UnixMilli()
	shanghai := 8 * 60 * 60
	utc := dayKeyIn(now, shanghai)
	if utc != "2026-12-16" {
		t.Fatalf("dayKeyIn = %s, want 2026-12-16", utc)
	}

	res := Answer(AnswerRequest{WordID: "a", Correct: true, Now: now, UTCOffset: shanghai})
	if res.Progress.DailyDay != utc {
		t.Fatalf("dailyDay = %s, want %s", res.Progress.DailyDay, utc)
	}
	if res.Progress.DailyDay == dayKeyIn(now, 0) {
		t.Fatalf("dailyDay 落到了 UTC 日期 %s", res.Progress.DailyDay)
	}

	// 已有当天记录时，按偏移推出的日期要能命中，从而累加计数
	previous := Progress{WordID: "a", DailyDay: utc, DailyCount: 1, SeenCount: 1}
	again := Answer(AnswerRequest{WordID: "a", Progress: []Progress{previous}, Correct: true, Now: now, UTCOffset: shanghai})
	if again.Progress.DailyCount != 2 {
		t.Fatalf("dailyCount = %d, want 2", again.Progress.DailyCount)
	}

	// Select 在 Today 缺省时同样走偏移
	sel := Select(SelectRequest{
		Words:     []Word{{ID: "a", Rank: 1}},
		Progress:  []Progress{{WordID: "a", DueAt: 1, IntervalDays: 1, DailyCount: 0, DailyDay: ""}},
		Goal:      1,
		Now:       now,
		Seed:      1,
		UTCOffset: shanghai,
	})
	if len(sel.IDs) != 1 {
		t.Fatalf("select ids = %v", sel.IDs)
	}

	// 显式传入 Today 时以调用方为准
	explicit := Answer(AnswerRequest{WordID: "a", Correct: true, Now: now, Today: "2026-01-02", UTCOffset: shanghai})
	if explicit.Progress.DailyDay != "2026-01-02" {
		t.Fatalf("explicit today ignored: %s", explicit.Progress.DailyDay)
	}
}
