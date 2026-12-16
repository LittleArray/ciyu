package core

import "time"

type Daily struct {
	Day   string `json:"day"`
	Count int    `json:"count"`
}

type SummaryRequest struct {
	Total    int        `json:"total"`
	Progress []Progress `json:"progress"`
	Wrong    []Wrong    `json:"wrong"`
	Daily    []Daily    `json:"daily"`
	Today    string     `json:"today"`
	// Round 是本轮（SESSION）的作答统计。为 nil 表示没有进行中的轮次。
	Round *RoundStats `json:"round,omitempty"`
	// GoalPerRound 是本轮设定的词数；Round 缺省时用它判断是否需要提示。
	GoalPerRound int `json:"goalPerRound,omitempty"`
}

// RoundStats is the per-round tally for the words answered in this session.
// 前端只负责按会话记录计数，正确率与自洽性判断集中在 core 里做，
// 避免前端各处自己算一套、结果对不上。
type RoundStats struct {
	Total    int `json:"total"`
	Answered int `json:"answered"`
	Correct  int `json:"correct"`
	Wrong    int `json:"wrong"`
}

// RoundSummary is the validated view of one finished round.
type RoundSummary struct {
	Total    int  `json:"total"`
	Answered int  `json:"answered"`
	Correct  int  `json:"correct"`
	Wrong    int  `json:"wrong"`
	Accuracy *int `json:"accuracy"` // nil 表示本轮没有可用的作答记录
	// Complete 表示本轮词已全部作答，前端据此决定是否进入小结页。
	Complete bool `json:"complete"`
	// Answering 表示本轮已开始但未结束，前端据此收起首页进度卡片。
	Answering bool `json:"answering"`
}

// summarizeRound 把会话计数收敛成可信的数字：
//   - 答对与答错相加不得超过本轮词数
//   - 已作答数不超过本轮词数，且不小于已判分的题数
//   - 两者不自洽时不给正确率，而不是编一个数出来
func summarizeRound(round *RoundStats) *RoundSummary {
	if round == nil {
		return nil
	}
	total := round.Total
	if total < 0 {
		total = 0
	}
	correct := clamp(round.Correct, 0, total)
	wrong := clamp(round.Wrong, 0, total-correct)
	graded := correct + wrong
	answered := clamp(round.Answered, graded, total)

	out := &RoundSummary{Total: total, Answered: answered, Correct: correct, Wrong: wrong}
	if graded > 0 {
		value := correct * 100 / graded
		out.Accuracy = &value
	}
	if total > 0 {
		out.Complete = answered >= total
		out.Answering = answered > 0 && !out.Complete
	}
	return out
}

func clamp(value, min, max int) int {
	if value < min {
		return min
	}
	if value > max {
		return max
	}
	return value
}

type WeekDay struct {
	Day   string `json:"day"`
	Label string `json:"label"`
	Count int    `json:"count"`
	Today bool   `json:"today"`
}

type Summary struct {
	Total       int           `json:"total"`
	Learned     int           `json:"learned"`
	Mastered    int           `json:"mastered"`
	WrongReview int           `json:"wrongReview"`
	WrongEvents int           `json:"wrongEvents"`
	WrongTotal  int           `json:"wrongTotal"`
	Correct     int           `json:"correct"`
	Wrong       int           `json:"wrong"`
	Accuracy    *int          `json:"accuracy"`
	TodayCount  int           `json:"todayCount"`
	ActiveDays  int           `json:"activeDays"`
	Streak      int           `json:"streak"`
	Week        []WeekDay     `json:"week"`
	Round       *RoundSummary `json:"round,omitempty"`
}

func Summarize(req SummaryRequest) Summary {
	out := Summary{Total: req.Total, Round: summarizeRound(req.Round)}
	counts := make(map[string]int, len(req.Daily))
	for _, d := range req.Daily {
		if d.Count > 0 {
			out.ActiveDays++
			counts[d.Day] = d.Count
		}
	}
	for _, p := range req.Progress {
		if p.SeenCount > 0 {
			out.Learned++
		}
		if p.Mastered {
			out.Mastered++
		}
		out.Correct += p.CorrectCount
		out.Wrong += p.WrongCount
	}
	for _, w := range req.Wrong {
		out.WrongTotal++
		if !w.Mastered {
			out.WrongReview++
		}
		out.WrongEvents += w.WrongCount
	}
	if total := out.Correct + out.Wrong; total > 0 {
		value := int(float64(out.Correct) / float64(total) * 100)
		out.Accuracy = &value
	}
	out.TodayCount = counts[req.Today]

	// Streak counts consecutive days ending today (or yesterday if today has no record).
	if req.Today != "" {
		today, err := time.Parse("2006-01-02", req.Today)
		if err == nil {
			cursor := today
			if counts[req.Today] == 0 {
				cursor = cursor.AddDate(0, 0, -1)
			}
			for counts[cursor.Format("2006-01-02")] > 0 {
				out.Streak++
				cursor = cursor.AddDate(0, 0, -1)
			}
		}
	}

	labels := [...]string{"日", "一", "二", "三", "四", "五", "六"}
	out.Week = make([]WeekDay, 0, 7)
	if req.Today != "" {
		today, err := time.Parse("2006-01-02", req.Today)
		if err == nil {
			for offset := 6; offset >= 0; offset-- {
				date := today.AddDate(0, 0, -offset)
				key := date.Format("2006-01-02")
				out.Week = append(out.Week, WeekDay{
					Day: key, Label: labels[int(date.Weekday())],
					Count: counts[key], Today: offset == 0,
				})
			}
		}
	}
	return out
}
