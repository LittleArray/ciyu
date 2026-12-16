package core

import (
	"math"
	"sort"
	"strings"
	"unicode"
)

// Diagnosis turns learning records into "what to study next".
//
// Every number in a DiagnoseReport is computed here. The language model only
// turns this report into prose; it never computes or asserts a statistic.
// See docs/DIAGNOSIS.md for the rules these constants implement.

// DefaultDiagnoseWeights is used when the caller does not override anything.
var DefaultDiagnoseWeights = DiagnoseWeights{
	Wrong:           3.0,
	WrongCap:        6,
	Overdue:         1.5,
	OverdueCap:      3,
	LastWrong:       2.0,
	Rank:            1.0,
	MasteredPenalty: 4.0,
}

var layerBonus = map[Layer]float64{
	LayerFalseMastery: 3.0,
	LayerRepeated:     2.0,
	LayerFragile:      0.5,
	LayerOverdue:      1.0,
	LayerStable:       0,
	LayerNormal:       0,
}

var layerLabel = map[Layer]string{
	LayerFalseMastery: "假掌握",
	LayerRepeated:     "反复错",
	LayerFragile:      "单次脆记",
	LayerOverdue:      "逾期待救",
	LayerStable:       "已稳固",
	LayerNormal:       "普通",
}

// LayerOrder fixes the reporting order, so the page is stable run to run.
var LayerOrder = []Layer{LayerFalseMastery, LayerRepeated, LayerFragile, LayerOverdue, LayerStable, LayerNormal}

const (
	// confusionSimilarity is the bigram Jaccard threshold for a candidate.
	confusionSimilarity = 0.12
	maxConfusionRows    = 3
	maxPriorityRows     = 10
	backlogThreshold    = 200
)

func weightsOr(override *DiagnoseWeights) DiagnoseWeights {
	out := DefaultDiagnoseWeights
	if override == nil {
		return out
	}
	// A zero field means "keep the default": callers usually override one knob.
	if override.Wrong != 0 {
		out.Wrong = override.Wrong
	}
	if override.WrongCap != 0 {
		out.WrongCap = override.WrongCap
	}
	if override.Overdue != 0 {
		out.Overdue = override.Overdue
	}
	if override.OverdueCap != 0 {
		out.OverdueCap = override.OverdueCap
	}
	if override.LastWrong != 0 {
		out.LastWrong = override.LastWrong
	}
	if override.Rank != 0 {
		out.Rank = override.Rank
	}
	if override.MasteredPenalty != 0 {
		out.MasteredPenalty = override.MasteredPenalty
	}
	return out
}

// LayerOf decides a word's layer. The order is significant: the first match
// wins, so a false-mastery word is never also counted as merely repeated.
func LayerOf(seen, correct, wrong, interval int, acc, overdueRatio float64, mastered bool) Layer {
	switch {
	case mastered && wrong >= 3:
		return LayerFalseMastery
	case wrong >= 2 || (wrong == 1 && seen >= 3):
		return LayerRepeated
	case seen == 1 && correct == 1:
		return LayerFragile
	case !mastered && overdueRatio > 2:
		return LayerOverdue
	case interval >= 7 && acc >= 0.8 && wrong == 0:
		return LayerStable
	default:
		return LayerNormal
	}
}

// EaseFor scales a review interval down for words the user keeps getting wrong.
// Below three answers the accuracy is too noisy to trust, so it stays neutral.
func EaseFor(acc float64, seen int) float64 {
	if seen < 3 {
		return 1.0
	}
	return clampFloat(0.5+acc, 0.6, 1.5)
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// scoreOf mirrors the formula in docs/DIAGNOSIS.md section 4.
func scoreOf(row DiagnoseRow, w DiagnoseWeights) float64 {
	score := w.Wrong*math.Min(float64(row.Wrong), w.WrongCap) +
		w.Overdue*math.Min(row.OverdueRatio, w.OverdueCap) +
		w.Rank*row.RankNorm +
		layerBonus[row.Layer]
	if row.LastWrong {
		score += w.LastWrong
	}
	if row.Layer == LayerStable {
		score -= w.MasteredPenalty
	}
	return score
}

// runesOf keeps CJK and latin letters only, in order.
func runesOf(text string) []rune {
	s := make([]rune, 0, len(text))
	for _, r := range text {
		if unicode.Is(unicode.Han, r) || unicode.IsLetter(r) {
			s = append(s, r)
		}
	}
	return s
}

// gram is one bigram packed into 32 bits. Both runes are folded to 16 bits,
// which is collision-free for the CJK and latin ranges a CET-4 meaning uses.
type gram uint32

// gramsOf returns the sorted, de-duplicated bigrams of the kept characters.
//
// A map was used first; a CPU profile showed 70% of the diagnosis time inside
// map hashing, so sorted slices with a two-pointer intersection replaced it.
// The result stays exact: a 512-bit hashed sketch was tried and turned 268
// real confusions into 488 by colliding unrelated meanings.
func gramsOf(text string) []gram {
	s := runesOf(text)
	if len(s) < 2 {
		return nil
	}
	out := make([]gram, 0, len(s)-1)
	for i := 0; i+1 < len(s); i++ {
		out = append(out, gram(uint32(s[i]&0xffff)<<16|uint32(s[i+1]&0xffff)))
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	// de-duplicate in place
	n := 1
	for i := 1; i < len(out); i++ {
		if out[i] != out[n-1] {
			out[n] = out[i]
			n++
		}
	}
	return out[:n]
}

// jaccard is the exact overlap of two sorted gram slices.
func jaccard(sa, sb []gram) float64 {
	if len(sa) == 0 || len(sb) == 0 {
		return 0
	}
	i, j, inter := 0, 0, 0
	for i < len(sa) && j < len(sb) {
		switch {
		case sa[i] == sb[j]:
			inter++
			i++
			j++
		case sa[i] < sb[j]:
			i++
		default:
			j++
		}
	}
	return float64(inter) / float64(len(sa)+len(sb)-inter)
}

// Similarity is the bigram Jaccard overlap of two strings, in [0,1].
// It is used only to shortlist confusion candidates locally; the model picks
// among the shortlist and never invents a candidate.
func Similarity(a, b string) float64 {
	return jaccard(gramsOf(a), gramsOf(b))
}

// runeSet is a cheap membership filter used to skip the expensive bigram
// Jaccard when two meanings share no character at all. On this dictionary that
// rejects most of the 553×6180 pairs before they allocate anything.
func runeSet(text string) [2]uint64 {
	var bits [2]uint64
	for _, r := range text {
		if !unicode.Is(unicode.Han, r) && !unicode.IsLetter(r) {
			continue
		}
		h := uint32(r) % 128
		if h < 64 {
			bits[0] |= 1 << h
		} else {
			bits[1] |= 1 << (h - 64)
		}
	}
	return bits
}

func shareRune(a, b [2]uint64) bool {
	return a[0]&b[0] != 0 || a[1]&b[1] != 0
}

// Diagnose computes the full report for one snapshot.
func Diagnose(req DiagnoseRequest) DiagnoseReport {
	now := req.Now
	if now == 0 {
		now = 0
	}
	w := weightsOr(req.Weights)
	report := DiagnoseReport{GeneratedAt: now, Layers: map[string]DiagnoseLayer{}}

	wordByID := make(map[string]Word, len(req.Words))
	minRank, maxRank := 0, 0
	for _, word := range req.Words {
		wordByID[word.ID] = word
		if word.Rank > 0 {
			if minRank == 0 || word.Rank < minRank {
				minRank = word.Rank
			}
			if word.Rank > maxRank {
				maxRank = word.Rank
			}
		}
	}

	rows := make([]DiagnoseRow, 0, len(req.Progress))
	for _, p := range req.Progress {
		word, known := wordByID[p.WordID]
		if !known {
			// 词库查不到的行（旧词库、导入残留）没有可展示的内容，
			// 不进分层与优先清单；已学数在 Counts.Learned 里另行统计。
			continue
		}
		interval := p.IntervalDays
		var overdue float64
		if p.DueAt > 0 && now > p.DueAt {
			overdue = float64(now-p.DueAt) / float64(Day)
		}
		var overdueRatio float64
		switch {
		case interval > 0:
			overdueRatio = overdue / float64(interval)
		case overdue > 0:
			overdueRatio = 3
		}
		acc := 0.0
		if p.SeenCount > 0 {
			acc = float64(p.CorrectCount) / float64(p.SeenCount)
		}
		rankNorm := 0.5
		if maxRank > minRank && word.Rank > 0 {
			rankNorm = 1 - float64(word.Rank-minRank)/float64(maxRank-minRank)
		}
		row := DiagnoseRow{
			WordID:       p.WordID,
			Word:         word.Word,
			Pos:          wordDisplayPos(word),
			Meaning:      word.Meaning,
			Seen:         p.SeenCount,
			Correct:      p.CorrectCount,
			Wrong:        p.WrongCount,
			Acc:          acc,
			Streak:       p.Streak,
			Interval:     interval,
			Overdue:      overdue,
			OverdueRatio: overdueRatio,
			LastWrong:    p.LastResult == "wrong",
			Mastered:     p.Mastered,
			RankNorm:     rankNorm,
		}
		row.Layer = LayerOf(p.SeenCount, p.CorrectCount, p.WrongCount, interval, acc, overdueRatio, p.Mastered)
		row.Score = scoreOf(row, w)
		rows = append(rows, row)

		if p.DueAt > 0 && p.DueAt <= now {
			report.Counts.DueNow++
		}
		if overdue > 0 {
			report.Counts.OverdueRows++
		}
		if p.Mastered {
			report.Counts.Mastered++
		}
		switch row.Layer {
		case LayerFalseMastery:
			report.Counts.FalseMastery++
		case LayerRepeated:
			report.Counts.Repeated++
		case LayerFragile:
			report.Counts.Fragile++
		case LayerOverdue:
			report.Counts.Overdue++
		case LayerStable:
			report.Counts.Stable++
		default:
			report.Counts.Normal++
		}
	}
	report.Counts.Total = len(req.Words)
	// learned 是「有作答记录的词」；进度里查不到词条的脏行只跳过，不能因此少算已学词
	report.Counts.Learned = len(req.Progress)

	// Layer buckets with their top examples, in a fixed order.
	for _, layer := range LayerOrder {
		list := make([]DiagnoseRow, 0)
		for _, row := range rows {
			if row.Layer == layer {
				list = append(list, row)
			}
		}
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Score != list[j].Score {
				return list[i].Score > list[j].Score
			}
			return list[i].WordID < list[j].WordID
		})
		sample := make([]string, 0, 3)
		for i := 0; i < len(list) && i < 3; i++ {
			sample = append(sample, list[i].Word)
		}
		report.Layers[string(layer)] = DiagnoseLayer{Label: layerLabel[layer], Count: len(list), Sample: sample}
	}

	// Priority: everything but the stable layer, best score first.
	ranked := make([]DiagnoseRow, 0, len(rows))
	for _, row := range rows {
		if row.Layer != LayerStable {
			ranked = append(ranked, row)
		}
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].Score != ranked[j].Score {
			return ranked[i].Score > ranked[j].Score
		}
		if ranked[i].RankNorm != ranked[j].RankNorm {
			return ranked[i].RankNorm > ranked[j].RankNorm
		}
		return ranked[i].WordID < ranked[j].WordID
	})
	for i := 0; i < len(ranked) && i < maxPriorityRows; i++ {
		row := ranked[i]
		report.Priority = append(report.Priority, DiagnosePriority{
			Word:         row.Word,
			Pos:          row.Pos,
			Meaning:      row.Meaning,
			Layer:        row.Layer,
			LayerLabel:   layerLabel[row.Layer],
			Score:        round2(row.Score),
			Wrong:        row.Wrong,
			OverdueRatio: round2(row.OverdueRatio),
			LastWrong:    row.LastWrong,
		})
	}

	// Confusions: shortlist candidates locally, so the model only adjudicates.
	rowByID := make(map[string]DiagnoseRow, len(rows))
	for _, row := range rows {
		rowByID[row.WordID] = row
	}
	// 词条释义的 bigram 与字符位图各算一次，供所有误选比对复用
	meaningGrams := make([][]gram, len(req.Words))
	meaningRunes := make([][2]uint64, len(req.Words))
	for i, candidate := range req.Words {
		meaningGrams[i] = gramsOf(candidate.Meaning)
		meaningRunes[i] = runeSet(candidate.Meaning)
	}

	confusions := make([]DiagnoseConfusion, 0)
	unresolved := 0
	for _, wrongRow := range req.Wrong {
		selected := strings.TrimSpace(wrongRow.Selected)
		if selected == "" {
			continue
		}
		row, ok := rowByID[wrongRow.WordID]
		if !ok {
			continue
		}
		type scored struct {
			candidate  Word
			similarity float64
		}
		selGrams := gramsOf(selected)
		selRunes := runeSet(selected)
		matches := make([]scored, 0)
		for i, candidate := range req.Words {
			if candidate.ID == wrongRow.WordID || candidate.Meaning == "" {
				continue
			}
			// 字符位图无交集则 bigram 必然无交集，先挡掉大多数无关词条
			if !shareRune(selRunes, meaningRunes[i]) {
				continue
			}
			sim := jaccard(selGrams, meaningGrams[i])
			if sim >= confusionSimilarity {
				matches = append(matches, scored{candidate, sim})
			}
		}
		sort.SliceStable(matches, func(i, j int) bool {
			if matches[i].similarity != matches[j].similarity {
				return matches[i].similarity > matches[j].similarity
			}
			return matches[i].candidate.ID < matches[j].candidate.ID
		})
		if len(matches) > maxConfusionRows {
			matches = matches[:maxConfusionRows]
		}
		entry := DiagnoseConfusion{
			Word:         row.Word,
			Meaning:      row.Meaning,
			SelectedText: selected,
			WrongCount:   wrongRow.WrongCount,
		}
		for _, match := range matches {
			entry.Candidates = append(entry.Candidates, ConfusionCandidate{
				Word:       match.candidate.Word,
				Meaning:    match.candidate.Meaning,
				Similarity: math.Round(match.similarity*1000) / 1000,
			})
		}
		if len(entry.Candidates) == 0 {
			// No plausible target: the answer was probably random, not a mix-up.
			unresolved++
			continue
		}
		confusions = append(confusions, entry)
	}
	sort.SliceStable(confusions, func(i, j int) bool {
		if confusions[i].WrongCount != confusions[j].WrongCount {
			return confusions[i].WrongCount > confusions[j].WrongCount
		}
		return confusions[i].Word < confusions[j].Word
	})
	report.Confusions = confusions
	report.Unresolved = unresolved

	goal := req.Goal
	if goal <= 0 {
		goal = 20
	}
	report.Plan = planFor(goal, report.Counts)

	seenSum, correctSum := 0, 0
	neverReviewed := 0
	for _, row := range rows {
		seenSum += row.Seen
		correctSum += row.Correct
		if row.Interval <= 1 {
			neverReviewed++
		}
	}
	if seenSum > 0 {
		report.Metrics.Acc = float64(correctSum) / float64(seenSum)
	}
	if len(rows) > 0 {
		report.Metrics.AvgSeen = float64(seenSum) / float64(len(rows))
	}
	report.Metrics.NeverReviewed = neverReviewed

	return report
}

// planFor implements S4 and S5: a review quota that follows the backlog, and a
// new-word quota that halves once the backlog passes the threshold.
func planFor(goal int, counts DiagnoseCounts) DiagnosePlan {
	baseReview := int(math.Round(float64(goal) * 0.4))
	reviewFloor := int(math.Ceil(float64(counts.DueNow) * 0.1))
	reviewCap := int(math.Round(float64(goal) * 0.7))
	if reviewCap < 1 {
		reviewCap = goal
	}
	review := baseReview
	if reviewFloor > review {
		review = reviewFloor
	}
	if review > reviewCap {
		review = reviewCap
	}
	if review < 1 {
		review = 1
	}
	newQuota := goal - review
	if newQuota < 0 {
		newQuota = 0
	}
	if counts.DueNow > backlogThreshold {
		newQuota /= 2
	}
	focus := make([]string, 0, 3)
	if counts.FalseMastery > 0 {
		focus = append(focus, "假掌握")
	}
	if counts.Repeated > 0 {
		focus = append(focus, "反复错")
	}
	if counts.Overdue > 0 {
		focus = append(focus, "逾期待救")
	}
	return DiagnosePlan{
		Goal:        goal,
		DailyReview: review,
		DailyNew:    newQuota,
		DueNow:      counts.DueNow,
		Focus:       focus,
		Backlogged:  counts.DueNow > backlogThreshold,
	}
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

// wordDisplayPos prefers the Chinese label (动词) over the abbreviation (verb),
// so the report reads the same as the rest of the app.
func wordDisplayPos(w Word) string {
	if w.PosLabel != "" {
		return w.PosLabel
	}
	return w.Pos
}
