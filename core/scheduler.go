package core

import (
	"math"
	"math/rand"
	"sort"
	"time"
)

const (
	Minute        int64 = 60 * 1000
	Day           int64 = 24 * 60 * 60 * 1000
	MaxDailyCount       = 2
	WrongCooldown       = 10 * Minute
	// FirstCorrectDelay 是首次答对后的确认间隔（S1）：先短确认，再进入常规间隔。
	FirstCorrectDelay int64 = 12 * 60 * Minute
)

var Intervals = []int{1, 2, 4, 7, 14}

// dayKeyIn 按调用方给出的 UTC 偏移（秒，与 JS 的 getTimezoneOffset 符号相反）取日期。
// wasm 宿主没有时区数据库，time.Local 恒为 UTC，所以「今天」不能从 now 推导，
// 只能由调用方说明偏移或直接传 Today。
func dayKeyIn(now int64, offsetSeconds int) string {
	return time.UnixMilli(now).UTC().Add(time.Duration(offsetSeconds) * time.Second).Format("2006-01-02")
}

func capOK(p Progress, today string) bool {
	return p.DailyDay != today || p.DailyCount < MaxDailyCount
}

func progressMap(rows []Progress) map[string]Progress {
	out := make(map[string]Progress, len(rows))
	for _, row := range rows {
		out[row.WordID] = row
	}
	return out
}

func wrongMap(rows []Wrong) map[string]Wrong {
	out := make(map[string]Wrong, len(rows))
	for _, row := range rows {
		out[row.WordID] = row
	}
	return out
}

func shuffle(ids []string, rng *rand.Rand) {
	for i := len(ids) - 1; i > 0; i-- {
		j := rng.Intn(i + 1)
		ids[i], ids[j] = ids[j], ids[i]
	}
}

func contains(set map[string]bool, id string) bool { return set[id] }

// Select builds one round. It deliberately keeps all storage outside the core:
// callers pass a snapshot, and persist the returned IDs.
func Select(req SelectRequest) Session {
	if req.Goal <= 0 {
		req.Goal = 20
	}
	if req.Today == "" {
		req.Today = dayKeyIn(req.Now, req.UTCOffset)
	}
	rng := rand.New(rand.NewSource(req.Seed))
	progress := progressMap(req.Progress)
	wrong := wrongMap(req.Wrong)
	words := make(map[string]Word, len(req.Words))
	for _, w := range req.Words {
		words[w.ID] = w
	}

	// S4 / S5：优先采用诊断给出的配额；未提供时回退到固定 40%，保持兼容。
	reviewQuota := int(math.Round(float64(req.Goal) * 0.4))
	newQuota := req.Goal - reviewQuota
	if req.ReviewQuota > 0 || req.NewQuota > 0 {
		reviewQuota = clampInt(req.ReviewQuota, 0, req.Goal)
		newQuota = clampInt(req.NewQuota, 0, req.Goal-reviewQuota)
		// 两段加起来不足一轮时，把余量让给复习：积压时优先消化旧词。
		if spare := req.Goal - reviewQuota - newQuota; spare > 0 {
			reviewQuota += spare
		}
	}
	masteredQuota := int(math.Round(float64(req.Goal) * 0.1))
	ids := make([]string, 0, req.Goal)
	seen := make(map[string]bool)

	add := func(id string) {
		if id == "" || seen[id] {
			return
		}
		if _, ok := words[id]; !ok {
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}

	// Wrong words are exempt from the daily cap and have a 10-minute cooldown.
	type dueItem struct {
		id         string
		due        int64
		wrongCount int
	}
	wrongDue := make([]dueItem, 0, len(wrong))
	for id, w := range wrong {
		if w.Mastered || w.ReinforcedDay == req.Today {
			continue
		}
		p, ok := progress[id]
		if !ok || p.DueAt == 0 || p.DueAt > req.Now {
			continue
		}
		wrongDue = append(wrongDue, dueItem{id, p.DueAt, w.WrongCount})
	}
	sort.Slice(wrongDue, func(i, j int) bool {
		if wrongDue[i].wrongCount != wrongDue[j].wrongCount {
			return wrongDue[i].wrongCount > wrongDue[j].wrongCount
		}
		if wrongDue[i].due != wrongDue[j].due {
			return wrongDue[i].due < wrongDue[j].due
		}
		return wrongDue[i].id < wrongDue[j].id
	})
	for _, item := range wrongDue {
		if len(ids) >= reviewQuota {
			break
		}
		add(item.id)
	}

	// Ordinary due review excludes wrong words and obeys the 2/day cap.
	remaining := reviewQuota - len(ids)
	if remaining > 0 {
		type dueItem struct {
			id  string
			due int64
		}
		due := make([]dueItem, 0)
		for id, p := range progress {
			if p.Mastered || !capOK(p, req.Today) || p.DueAt == 0 || p.DueAt > req.Now {
				continue
			}
			if _, isWrong := wrong[id]; isWrong {
				continue
			}
			due = append(due, dueItem{id, p.DueAt})
		}
		sort.Slice(due, func(i, j int) bool {
			if due[i].due != due[j].due {
				return due[i].due < due[j].due
			}
			return due[i].id < due[j].id
		})
		for _, item := range due {
			if len(ids) >= reviewQuota {
				break
			}
			add(item.id)
		}
	}

	// New words: no progress row.
	reviewAdded := len(ids)
	newTarget := req.Goal - reviewAdded
	if extra := reviewQuota - reviewAdded; extra > 0 {
		newTarget = newQuota + extra
	}
	if newTarget > req.Goal-reviewAdded {
		newTarget = req.Goal - reviewAdded
	}
	fresh := make([]Word, 0)
	for _, w := range req.Words {
		if _, seen := progress[w.ID]; !seen {
			fresh = append(fresh, w)
		}
	}
	sort.Slice(fresh, func(i, j int) bool {
		if fresh[i].Rank != fresh[j].Rank {
			return fresh[i].Rank < fresh[j].Rank
		}
		return fresh[i].ID < fresh[j].ID
	})
	if len(fresh) > newTarget*3 {
		fresh = fresh[:newTarget*3]
	}
	freshIDs := make([]string, len(fresh))
	for i, w := range fresh {
		freshIDs[i] = w.ID
	}
	shuffle(freshIDs, rng)
	newAdded := 0
	for _, id := range freshIDs {
		if newAdded >= newTarget || len(ids) >= req.Goal {
			break
		}
		before := len(ids)
		add(id)
		if len(ids) > before {
			newAdded++
		}
	}

	// Mastered refresher: only when due, about 10% of the time.
	masteredDue := make([]string, 0)
	for id, p := range progress {
		if !p.Mastered || !capOK(p, req.Today) || p.DueAt == 0 || p.DueAt > req.Now {
			continue
		}
		masteredDue = append(masteredDue, id)
	}
	sort.Strings(masteredDue)
	shuffle(masteredDue, rng)
	picked := 0
	for _, id := range masteredDue {
		if picked >= masteredQuota || rng.Float64() >= 0.1 {
			continue
		}
		if seen[id] {
			continue
		}
		if len(ids) >= req.Goal {
			removed := ids[len(ids)-1]
			delete(seen, removed)
			ids = ids[:len(ids)-1]
		}
		add(id)
		picked++
	}

	// Fill short rounds with ordinary seen words, then any non-wrong word.
	if len(ids) < req.Goal {
		fill := make([]Progress, 0)
		for id, p := range progress {
			if p.Mastered || !capOK(p, req.Today) {
				continue
			}
			if _, isWrong := wrong[id]; isWrong {
				continue
			}
			fill = append(fill, p)
		}
		sort.Slice(fill, func(i, j int) bool {
			if fill[i].LastSeen != fill[j].LastSeen {
				return fill[i].LastSeen < fill[j].LastSeen
			}
			return fill[i].WordID < fill[j].WordID
		})
		for _, p := range fill {
			if len(ids) >= req.Goal {
				break
			}
			add(p.WordID)
		}
	}
	if len(ids) < req.Goal {
		random := make([]string, 0, len(req.Words))
		for _, w := range req.Words {
			if _, isWrong := wrong[w.ID]; isWrong {
				continue
			}
			p, ok := progress[w.ID]
			if ok && (p.Mastered || !capOK(p, req.Today)) {
				continue
			}
			random = append(random, w.ID)
		}
		shuffle(random, rng)
		for _, id := range random {
			if len(ids) >= req.Goal {
				break
			}
			add(id)
		}
	}
	shuffle(ids, rng)

	reviewCount := 0
	for _, id := range ids {
		if _, ok := progress[id]; ok {
			reviewCount++
		}
	}
	// 回报实际采用的配额：复习不足时新词会吃掉余量，这里反映真实分配。
	actualNew := len(ids) - reviewCount
	return Session{
		IDs:         ids,
		ReviewCount: reviewCount,
		NewCount:    actualNew,
		Goal:        req.Goal,
		ReviewQuota: len(ids) - actualNew,
		NewQuota:    actualNew,
	}
}

// Answer applies one correct/wrong answer and returns the records to persist.
func Answer(req AnswerRequest) AnswerResult {
	if req.Today == "" {
		req.Today = dayKeyIn(req.Now, req.UTCOffset)
	}
	var previous Progress
	for _, p := range req.Progress {
		if p.WordID == req.WordID {
			previous = p
			break
		}
	}
	var wrongPtr *Wrong
	for i := range req.Wrong {
		if req.Wrong[i].WordID == req.WordID {
			w := req.Wrong[i]
			wrongPtr = &w
			break
		}
	}

	dailyCount := 1
	if previous.DailyDay == req.Today {
		dailyCount = previous.DailyCount + 1
	}
	nextStreak := 0
	if req.Correct {
		nextStreak = previous.Streak + 1
	}
	previousWrongStreak := 0
	if wrongPtr != nil {
		previousWrongStreak = wrongPtr.CorrectStreak
	}
	nextWrongStreak := 0
	if req.Correct && wrongPtr != nil {
		nextWrongStreak = previousWrongStreak + 1
	}
	inReinforcement := wrongPtr != nil && previousWrongStreak < 2

	stage := previous.Stage
	interval := previous.IntervalDays
	mastered := previous.Mastered
	dueAt := previous.DueAt
	if req.Correct {
		stage = min(5, stage+1)
		interval = scaledInterval(stage, previous)
		dueAt = req.Now + int64(interval)*Day
		// S1：第一次答对只算「建立」，12 小时后再确认一次，
		// 否则大量词会在次日集中到期（真实数据里 2112 词有 1559 词如此）。
		if previous.SeenCount == 0 {
			dueAt = req.Now + FirstCorrectDelay
		}
		// S3：错过的词不靠单次答对升格为已掌握。
		mastered = mastered || deservesMastery(stage, previous)
		if inReinforcement && nextWrongStreak < 2 {
			dueAt = req.Now + WrongCooldown
		}
	} else {
		stage = 0
		interval = 0
		dueAt = req.Now + WrongCooldown
		mastered = false
	}

	progress := Progress{
		WordID:       req.WordID,
		SeenCount:    previous.SeenCount + 1,
		CorrectCount: previous.CorrectCount,
		WrongCount:   previous.WrongCount,
		Streak:       nextStreak,
		Mastered:     mastered,
		LastSeen:     req.Now,
		Stage:        stage,
		IntervalDays: interval,
		DueAt:        dueAt,
		DailyCount:   dailyCount,
		DailyDay:     req.Today,
	}
	if req.Correct {
		progress.CorrectCount++
	} else {
		progress.WrongCount++
	}

	var updatedWrong *Wrong
	if !req.Correct {
		count := 1
		lastAt := req.Now
		if wrongPtr != nil {
			count = wrongPtr.WrongCount + 1
		}
		updatedWrong = &Wrong{
			WordID:     req.WordID,
			WrongCount: count,
			LastAt:     lastAt,
		}
	} else if wrongPtr != nil {
		reinforced := ""
		if nextWrongStreak >= 2 {
			reinforced = req.Today
		}
		updatedWrong = &Wrong{
			WordID:        req.WordID,
			WrongCount:    wrongPtr.WrongCount,
			CorrectStreak: nextWrongStreak,
			Mastered:      mastered,
			Selected:      wrongPtr.Selected,
			LastAt:        wrongPtr.LastAt,
			ReinforcedDay: reinforced,
		}
	}
	return AnswerResult{Progress: progress, Wrong: updatedWrong, Mastered: mastered}
}

// scaledInterval applies the per-word ease to the stage's base interval (S2).
// A word answered correctly every time keeps the base interval; a word that
// keeps missing backs off to 60% of it.
func scaledInterval(stage int, previous Progress) int {
	base := Intervals[max(0, min(stage-1, len(Intervals)-1))]
	if base <= 0 {
		return base
	}
	acc := 1.0
	if previous.SeenCount > 0 {
		acc = float64(previous.CorrectCount) / float64(previous.SeenCount)
	}
	ease := EaseFor(acc, previous.SeenCount)
	scaled := int(math.Round(float64(base) * ease))
	if scaled < 1 {
		scaled = 1
	}
	return scaled
}

// deservesMastery guards the mastery flag (S3). Reaching the last stage is
// enough for a word that was rarely missed; a word missed three or more times
// has to earn four correct answers in a row first.
func deservesMastery(stage int, previous Progress) bool {
	if stage < 5 {
		return false
	}
	if previous.WrongCount < 3 {
		return true
	}
	// previous.Streak 是作答前的连对次数；本次答对后变为 Streak+1，
	// 因此这里要求作答前已连对 3 次，即总共连对 4 次。
	return previous.Streak >= 3
}

func clampInt(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}
