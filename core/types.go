package core

// Word is the immutable content the scheduler needs.
type Word struct {
	ID      string `json:"id"`
	Word    string `json:"word"`
	Pos     string `json:"pos"`
	Meaning string `json:"meaning"`
	Rank    int    `json:"rank"`
}

// Progress is the user's scheduling state for one word.
type Progress struct {
	WordID       string `json:"wordId"`
	SeenCount    int    `json:"seenCount"`
	CorrectCount int    `json:"correctCount"`
	WrongCount   int    `json:"wrongCount"`
	Streak       int    `json:"correctStreak"`
	Mastered     bool   `json:"mastered"`
	LastSeen     int64  `json:"lastSeen"`
	Stage        int    `json:"stage"`
	IntervalDays int    `json:"intervalDays"`
	DueAt        int64  `json:"dueAt"`
	DailyCount   int    `json:"dailyCount"`
	DailyDay     string `json:"dailyDay"`
}

// Wrong is the reinforcement state for a word that was answered wrong.
type Wrong struct {
	WordID        string `json:"wordId"`
	WrongCount    int    `json:"wrongCount"`
	CorrectStreak int    `json:"correctStreak"`
	Mastered      bool   `json:"mastered"`
	Selected      string `json:"selected,omitempty"`
	LastAt        int64  `json:"lastAt"`
	ReinforcedDay string `json:"reinforcedDay,omitempty"`
}

// SelectRequest is a pure snapshot of everything selection needs.
type SelectRequest struct {
	Words    []Word     `json:"words"`
	Progress []Progress `json:"progress"`
	Wrong    []Wrong    `json:"wrong"`
	Goal     int        `json:"goal"`
	Now      int64      `json:"now"`
	Today    string     `json:"today"`
	Seed     int64      `json:"seed"`
}

// Session is the selected word IDs for one round.
type Session struct {
	IDs         []string `json:"ids"`
	ReviewCount int      `json:"reviewCount"`
	NewCount    int      `json:"newCount"`
	Goal        int      `json:"goal"`
}

// AnswerRequest updates one word.
type AnswerRequest struct {
	WordID   string     `json:"wordId"`
	Progress []Progress `json:"progress"`
	Wrong    []Wrong    `json:"wrong"`
	Correct  bool       `json:"correct"`
	Now      int64      `json:"now"`
	Today    string     `json:"today"`
}

// AnswerResult returns the updated scheduling records.
type AnswerResult struct {
	Progress Progress `json:"progress"`
	Wrong    *Wrong   `json:"wrong,omitempty"`
	Mastered bool     `json:"mastered"`
}
