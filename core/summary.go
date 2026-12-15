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
}

type WeekDay struct {
	Day   string `json:"day"`
	Label string `json:"label"`
	Count int    `json:"count"`
	Today bool   `json:"today"`
}

type Summary struct {
	Total       int       `json:"total"`
	Learned     int       `json:"learned"`
	Mastered    int       `json:"mastered"`
	WrongReview int       `json:"wrongReview"`
	WrongEvents int       `json:"wrongEvents"`
	WrongTotal  int       `json:"wrongTotal"`
	Correct     int       `json:"correct"`
	Wrong       int       `json:"wrong"`
	Accuracy    *int      `json:"accuracy"`
	TodayCount  int       `json:"todayCount"`
	ActiveDays  int       `json:"activeDays"`
	Streak      int       `json:"streak"`
	Week        []WeekDay `json:"week"`
}

func Summarize(req SummaryRequest) Summary {
	out := Summary{Total: req.Total}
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
