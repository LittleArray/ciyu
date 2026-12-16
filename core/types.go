package core

// Word is the immutable content the scheduler needs.
type Word struct {
	ID       string `json:"id"`
	Word     string `json:"word"`
	Pos      string `json:"pos"`
	PosLabel string `json:"posLabel,omitempty"`
	Meaning  string `json:"meaning"`
	Rank     int    `json:"rank"`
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

	// LastResult is only read by Diagnose; Answer leaves it empty so callers
	// that persist the returned Progress never clear the stored value.
	LastResult string `json:"lastResult,omitempty"`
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
	// UTCOffset 是设备时区相对 UTC 的秒数（东八区为 28800）。
	// wasm 里的 time.Local 恒为 UTC，Today 留空时用它推导「今天」。
	UTCOffset int `json:"utcOffset,omitempty"`

	// ReviewQuota / NewQuota 由诊断（core/diagnose.go planFor）给出。
	// 为 0 时按旧的 40% 固定比例回退，保证老调用方行为不变。
	ReviewQuota int `json:"reviewQuota,omitempty"`
	NewQuota    int `json:"newQuota,omitempty"`
}

// Session is the selected word IDs for one round.
type Session struct {
	IDs         []string `json:"ids"`
	ReviewCount int      `json:"reviewCount"`
	NewCount    int      `json:"newCount"`
	Goal        int      `json:"goal"`
	// ReviewQuota / NewQuota 是本轮实际采用的配额，便于前端说明取词依据。
	ReviewQuota int `json:"reviewQuota"`
	NewQuota    int `json:"newQuota"`
}

// AnswerRequest updates one word.
//
// Today 是调用方所在时区的日期（YYYY-MM-DD）。wasm 宿主不提供时区，
// core 里的 time.Local 是 UTC，因此调用方应当显式传入今天；
// 留空时退回到 UTCOffset 推导，而不是按 UTC 取日期。
type AnswerRequest struct {
	WordID    string     `json:"wordId"`
	Progress  []Progress `json:"progress"`
	Wrong     []Wrong    `json:"wrong"`
	Correct   bool       `json:"correct"`
	Now       int64      `json:"now"`
	Today     string     `json:"today"`
	UTCOffset int        `json:"utcOffset,omitempty"`
}

// AnswerResult returns the updated scheduling records.
type AnswerResult struct {
	Progress Progress `json:"progress"`
	Wrong    *Wrong   `json:"wrong,omitempty"`
	Mastered bool     `json:"mastered"`
}

// DiagnoseWeights tunes the priority score. Zero values fall back to the
// defaults in diagnose.go, so callers can override a single field.
type DiagnoseWeights struct {
	Wrong           float64 `json:"wrong"`
	WrongCap        float64 `json:"wrongCap"`
	Overdue         float64 `json:"overdue"`
	OverdueCap      float64 `json:"overdueCap"`
	LastWrong       float64 `json:"lastWrong"`
	Rank            float64 `json:"rank"`
	MasteredPenalty float64 `json:"masteredPenalty"`
}

// DiagnoseRequest is a pure snapshot for one diagnosis run. Words carry the
// content fields the report needs; Progress and Wrong are the scheduler rows.
type DiagnoseRequest struct {
	Words    []Word           `json:"words"`
	Progress []Progress       `json:"progress"`
	Wrong    []Wrong          `json:"wrong,omitempty"`
	Weights  *DiagnoseWeights `json:"weights,omitempty"`
	Goal     int              `json:"goal"`
	Now      int64            `json:"now"`
}

// Layer is the diagnosis bucket of one word. Layers are mutually exclusive
// and decided in the order A, B, C, D, E, F.
type Layer string

const (
	LayerFalseMastery Layer = "A"
	LayerRepeated     Layer = "B"
	LayerFragile      Layer = "C"
	LayerOverdue      Layer = "D"
	LayerStable       Layer = "E"
	LayerNormal       Layer = "F"
)

// DiagnoseRow is one word's derived metrics plus its layer and score.
type DiagnoseRow struct {
	WordID       string  `json:"wordId"`
	Word         string  `json:"word"`
	Pos          string  `json:"pos"`
	Meaning      string  `json:"meaning"`
	Seen         int     `json:"seen"`
	Correct      int     `json:"correct"`
	Wrong        int     `json:"wrong"`
	Acc          float64 `json:"acc"`
	Streak       int     `json:"streak"`
	Interval     int     `json:"interval"`
	Overdue      float64 `json:"overdue"`
	OverdueRatio float64 `json:"overdueRatio"`
	LastWrong    bool    `json:"lastWrong"`
	Mastered     bool    `json:"mastered"`
	RankNorm     float64 `json:"rankNorm"`
	Layer        Layer   `json:"layer"`
	Score        float64 `json:"score"`
}

// DiagnoseCounts is the layer histogram plus headline totals.
type DiagnoseCounts struct {
	FalseMastery int `json:"A"`
	Repeated     int `json:"B"`
	Fragile      int `json:"C"`
	Overdue      int `json:"D"`
	Stable       int `json:"E"`
	Normal       int `json:"F"`
	Total        int `json:"total"`
	Learned      int `json:"learned"`
	Mastered     int `json:"mastered"`
	DueNow       int `json:"dueNow"`
	OverdueRows  int `json:"overdueRows"`
}

// DiagnoseLayer is one bucket's summary, with a few example words.
type DiagnoseLayer struct {
	Label  string   `json:"label"`
	Count  int      `json:"count"`
	Sample []string `json:"sample"`
}

// DiagnosePriority is one entry of the "what to study first" list.
type DiagnosePriority struct {
	Word         string  `json:"word"`
	Pos          string  `json:"pos"`
	Meaning      string  `json:"meaning"`
	Layer        Layer   `json:"layer"`
	LayerLabel   string  `json:"layerLabel"`
	Score        float64 `json:"score"`
	Wrong        int     `json:"wrong"`
	OverdueRatio float64 `json:"overdueRatio"`
	LastWrong    bool    `json:"lastWrong"`
}

// ConfusionCandidate is a dictionary entry the user may have confused.
type ConfusionCandidate struct {
	Word       string  `json:"word"`
	Meaning    string  `json:"meaning"`
	Similarity float64 `json:"similarity"`
}

// DiagnoseConfusion pairs a wrong answer with the meanings it was confused with.
type DiagnoseConfusion struct {
	Word         string               `json:"word"`
	Meaning      string               `json:"meaning"`
	SelectedText string               `json:"selectedText"`
	WrongCount   int                  `json:"wrongCount"`
	Candidates   []ConfusionCandidate `json:"candidates"`
}

// DiagnosePlan is the daily quota recommendation.
type DiagnosePlan struct {
	Goal        int      `json:"goal"`
	DailyReview int      `json:"dailyReview"`
	DailyNew    int      `json:"dailyNew"`
	DueNow      int      `json:"dueNow"`
	Focus       []string `json:"focus"`
	Backlogged  bool     `json:"backlogged"`
}

// DiagnoseMetrics holds the headline numbers shown on the page.
type DiagnoseMetrics struct {
	Acc           float64 `json:"acc"`
	AvgSeen       float64 `json:"avgSeen"`
	NeverReviewed int     `json:"neverReviewed"`
}

// DiagnoseReport is the full result of one run.
type DiagnoseReport struct {
	GeneratedAt int64                    `json:"generatedAt"`
	Counts      DiagnoseCounts           `json:"counts"`
	Layers      map[string]DiagnoseLayer `json:"layers"`
	Priority    []DiagnosePriority       `json:"priority"`
	Confusions  []DiagnoseConfusion      `json:"confusions"`
	Unresolved  int                      `json:"unresolved"`
	Plan        DiagnosePlan             `json:"plan"`
	Metrics     DiagnoseMetrics          `json:"metrics"`
}
