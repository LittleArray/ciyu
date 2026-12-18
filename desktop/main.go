package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/sqlite"

	"ciyu"
)

// CoreService exposes the same pure decision core that the Android WebView
// loads as wasm.
type CoreService struct{}

func (CoreService) Version() string { return "0.1.0" }

func (CoreService) SelectSession(req core.SelectRequest) core.Session {
	return core.Select(req)
}

func (CoreService) Answer(req core.AnswerRequest) core.AnswerResult {
	return core.Answer(req)
}

func (CoreService) Summary(req core.SummaryRequest) core.Summary {
	return core.Summarize(req)
}

func (CoreService) Diagnose(req core.DiagnoseRequest) core.DiagnoseReport {
	return core.Diagnose(req)
}

type SchedulerSnapshot struct {
	Words    []core.Word     `json:"words"`
	Progress []core.Progress `json:"progress"`
	Wrong    []core.Wrong    `json:"wrong"`
}

// Snapshot returns everything Select needs, read with native SQLite.
func (DesktopService) Snapshot(ctx context.Context) (SchedulerSnapshot, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return SchedulerSnapshot{}, err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		return SchedulerSnapshot{}, err
	}
	defer db.Close()
	out := SchedulerSnapshot{}
	if rows, err := db.Query(ctx, "SELECT id, word, pos, meaning, rank FROM words"); err == nil {
		for _, row := range rows.Values {
			getS := func(i int) string {
				if v, ok := row[i].(string); ok {
					return v
				}
				return ""
			}
			getI := func(i int) int64 {
				if v, ok := row[i].(int64); ok {
					return v
				}
				return 0
			}
			out.Words = append(out.Words, core.Word{ID: getS(0), Word: getS(1), Pos: getS(2), Meaning: getS(3), Rank: int(getI(4))})
		}
	}
	if rows, err := db.Query(ctx, `SELECT word_id, seen_count, correct_count, wrong_count, correct_streak, mastered,
		last_seen, stage, interval_days, due_at, daily_count, daily_day FROM progress`); err == nil {
		for _, row := range rows.Values {
			getS := func(i int) string {
				if v, ok := row[i].(string); ok {
					return v
				}
				return ""
			}
			getI := func(i int) int64 {
				if v, ok := row[i].(int64); ok {
					return v
				}
				return 0
			}
			out.Progress = append(out.Progress, core.Progress{
				WordID: getS(0), SeenCount: int(getI(1)), CorrectCount: int(getI(2)), WrongCount: int(getI(3)),
				Streak: int(getI(4)), Mastered: getI(5) != 0, LastSeen: getI(6), Stage: int(getI(7)),
				IntervalDays: int(getI(8)), DueAt: getI(9), DailyCount: int(getI(10)), DailyDay: getS(11),
			})
		}
	}
	if rows, err := db.Query(ctx, "SELECT word_id, wrong_count, correct_streak, mastered, selected, last_at, reinforced_day FROM wrong_words"); err == nil {
		for _, row := range rows.Values {
			getS := func(i int) string {
				if v, ok := row[i].(string); ok {
					return v
				}
				return ""
			}
			getI := func(i int) int64 {
				if v, ok := row[i].(int64); ok {
					return v
				}
				return 0
			}
			out.Wrong = append(out.Wrong, core.Wrong{WordID: getS(0), WrongCount: int(getI(1)), CorrectStreak: int(getI(2)), Mastered: getI(3) != 0, Selected: getS(4), LastAt: getI(5), ReinforcedDay: getS(6)})
		}
	}
	return out, nil
}

// SetMastered updates the wrong/progress state natively.
func (DesktopService) SetMastered(ctx context.Context, id string, mastered bool) error {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{BusyTimeout: 3 * time.Second})
	if err != nil {
		return err
	}
	defer db.Close()
	now := time.Now().UnixMilli()
	stage := 0
	interval := 0
	due := now
	if mastered {
		stage = 5
		interval = 14
		due = now + 14*24*60*60*1000
	}
	_, err = db.Transaction(ctx, []sqlite.Statement{
		{SQL: "UPDATE wrong_words SET mastered=?, correct_streak=?, reinforced_day=NULL WHERE word_id=?", Args: []any{boolInt(mastered), map[bool]int{true: 5, false: 0}[mastered], id}},
		{SQL: `INSERT INTO progress(word_id,mastered,stage,interval_days,due_at,daily_count,daily_day)
			VALUES(?,?,?,?,?,0,NULL) ON CONFLICT(word_id) DO UPDATE SET mastered=excluded.mastered,
			stage=excluded.stage, interval_days=excluded.interval_days, due_at=excluded.due_at`,
			Args: []any{id, boolInt(mastered), stage, interval, due}},
	})
	return err
}

// RemoveWrong deletes a wrong entry natively.
func (DesktopService) RemoveWrong(ctx context.Context, id string) error {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{BusyTimeout: 3 * time.Second})
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Execute(ctx, "DELETE FROM wrong_words WHERE word_id=?", id)
	return err
}

// SetAnalysis caches an AI analysis natively.
func (DesktopService) SetAnalysis(ctx context.Context, id, payload, source string) error {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{BusyTimeout: 3 * time.Second})
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Execute(ctx, "INSERT OR REPLACE INTO analyses(word_id,json,source,updated_at) VALUES(?,?,?,?)", id, payload, source, time.Now().UnixMilli())
	return err
}

// LoadSession returns the native meta.session JSON, or "".
func (DesktopService) LoadSession(ctx context.Context) (string, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return "", err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		return "", err
	}
	defer db.Close()
	rows, err := db.Query(ctx, "SELECT value FROM meta WHERE key='session'")
	if err != nil || len(rows.Values) == 0 {
		return "", err
	}
	if v, ok := rows.Values[0][0].(string); ok {
		return v, nil
	}
	return "", nil
}

// SaveSession stores the session JSON in native SQLite.
func (DesktopService) SaveSession(ctx context.Context, session string) error {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{BusyTimeout: 3 * time.Second})
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.Execute(ctx, "INSERT INTO meta(key,value) VALUES('session',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", session)
	return err
}

type SaveAnswerRequest struct {
	WordID   string        `json:"wordId"`
	Correct  bool          `json:"correct"`
	Progress core.Progress `json:"progress"`
	Wrong    *core.Wrong   `json:"wrong,omitempty"`
	Selected string        `json:"selected"`
	Today    string        `json:"today"`
}

// SaveAnswer mirrors one answer into ciyu.db with native SQLite.
func (DesktopService) SaveAnswer(ctx context.Context, req SaveAnswerRequest) error {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{BusyTimeout: 3 * time.Second})
	if err != nil {
		return err
	}
	defer db.Close()

	p := req.Progress
	stmts := []sqlite.Statement{{
		SQL: `INSERT INTO progress
			(word_id, seen_count, correct_count, wrong_count, correct_streak, mastered, last_seen, last_result,
			 stage, interval_days, due_at, daily_count, daily_day)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(word_id) DO UPDATE SET
				seen_count=excluded.seen_count, correct_count=excluded.correct_count,
				wrong_count=excluded.wrong_count, correct_streak=excluded.correct_streak,
				mastered=excluded.mastered, last_seen=excluded.last_seen, last_result=excluded.last_result,
				stage=excluded.stage, interval_days=excluded.interval_days, due_at=excluded.due_at,
				daily_count=excluded.daily_count, daily_day=excluded.daily_day`,
		Args: []any{p.WordID, p.SeenCount, p.CorrectCount, p.WrongCount, p.Streak, boolInt(p.Mastered),
			p.LastSeen, map[bool]string{true: "correct", false: "wrong"}[req.Correct], p.Stage, p.IntervalDays,
			p.DueAt, p.DailyCount, p.DailyDay},
	}}
	if req.Wrong != nil {
		w := req.Wrong
		if req.Correct {
			stmts = append(stmts, sqlite.Statement{
				SQL:  "UPDATE wrong_words SET correct_streak=?, mastered=?, reinforced_day=? WHERE word_id=?",
				Args: []any{w.CorrectStreak, boolInt(w.Mastered), nullIfEmpty(w.ReinforcedDay), w.WordID},
			})
		} else {
			stmts = append(stmts, sqlite.Statement{
				SQL: `INSERT INTO wrong_words
					(word_id, wrong_count, correct_streak, mastered, selected, last_at, reinforced_day)
					VALUES (?, ?, 0, 0, ?, ?, NULL)
					ON CONFLICT(word_id) DO UPDATE SET wrong_count=excluded.wrong_count,
					correct_streak=0, mastered=0, selected=excluded.selected, last_at=excluded.last_at,
					reinforced_day=NULL`,
				Args: []any{w.WordID, w.WrongCount, req.Selected, w.LastAt},
			})
		}
	}
	stmts = append(stmts, sqlite.Statement{
		SQL:  "INSERT INTO daily_log(day,count) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET count=count+1",
		Args: []any{req.Today},
	})
	_, err = db.Transaction(ctx, stmts)
	return err
}

func stringValue(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
func nullIfEmpty(v string) any {
	if v == "" {
		return nil
	}
	return v
}

type WrongListRequest struct {
	Filter string `json:"filter"`
	Pos    string `json:"pos"`
	Errors string `json:"errors"`
	Search string `json:"search"`
	Limit  int    `json:"limit"`
	Offset int    `json:"offset"`
}

type WrongRow struct {
	ID             string  `json:"id"`
	Word           string  `json:"word"`
	PhoneticUK     string  `json:"phonetic_uk"`
	PhoneticUS     string  `json:"phonetic_us"`
	Pos            string  `json:"pos"`
	PosLabel       string  `json:"pos_label"`
	Meaning        string  `json:"meaning"`
	Translation    string  `json:"translation"`
	IsPhrase       int64   `json:"is_phrase"`
	Rank           int64   `json:"rank"`
	Sources        int64   `json:"sources"`
	Difficulty     int64   `json:"difficulty"`
	Frequency      float64 `json:"frequency"`
	WrongCount     int64   `json:"wrong_count"`
	CorrectStreak  int64   `json:"correct_streak"`
	Mastered       int64   `json:"mastered"`
	Selected       string  `json:"selected"`
	LastAt         int64   `json:"last_at"`
	AnalysisJSON   string  `json:"analysis_json"`
	AnalysisSource string  `json:"analysis_source"`
}

type WrongPage struct {
	Rows  []WrongRow `json:"rows"`
	Total int64      `json:"total"`
}

// WrongList reads the wrong-word page with native SQLite.
func (DesktopService) WrongList(ctx context.Context, req WrongListRequest) (WrongPage, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return WrongPage{}, err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		return WrongPage{}, err
	}
	defer db.Close()

	var where []string
	var args []any
	switch req.Filter {
	case "review":
		where = append(where, "ww.mastered = 0")
	case "mastered":
		where = append(where, "ww.mastered = 1")
	}
	if req.Pos != "" && req.Pos != "all" {
		if req.Pos == "other" {
			where = append(where, "w.pos NOT IN ('noun','verb','adjective','adverb')")
		} else {
			where = append(where, "w.pos = ?")
			args = append(args, req.Pos)
		}
	}
	switch req.Errors {
	case "1":
		where = append(where, "ww.wrong_count = 1")
	case "2-3":
		where = append(where, "ww.wrong_count BETWEEN 2 AND 3")
	case "4+":
		where = append(where, "ww.wrong_count >= 4")
	}
	if strings.TrimSpace(req.Search) != "" {
		query := "%" + strings.TrimSpace(req.Search) + "%"
		where = append(where, "(w.word LIKE ? OR w.meaning LIKE ? OR w.translation LIKE ?)")
		args = append(args, query, query, query)
	}
	whereSQL := ""
	if len(where) > 0 {
		whereSQL = "WHERE " + strings.Join(where, " AND ")
	}
	limit := req.Limit
	if limit <= 0 || limit > 200 {
		limit = 30
	}
	offset := req.Offset
	if offset < 0 {
		offset = 0
	}

	totalRows, err := db.Query(ctx, "SELECT COUNT(*) FROM wrong_words ww JOIN words w ON w.id = ww.word_id "+whereSQL, args...)
	if err != nil {
		return WrongPage{}, err
	}
	total := int64(0)
	if len(totalRows.Values) > 0 {
		if n, ok := totalRows.Values[0][0].(int64); ok {
			total = n
		}
	}

	query := `SELECT w.id, w.word, w.phonetic_uk, w.phonetic_us, w.pos, w.pos_label, w.meaning, w.translation,
		w.is_phrase, w.rank, w.sources, w.difficulty, w.frequency,
		ww.wrong_count, ww.correct_streak, ww.mastered, ww.selected, ww.last_at,
		COALESCE(a.json, ''), COALESCE(a.source, '')
		FROM wrong_words ww JOIN words w ON w.id = ww.word_id
		LEFT JOIN analyses a ON a.word_id = ww.word_id ` + whereSQL + ` ORDER BY ww.last_at DESC LIMIT ? OFFSET ?`
	rows, err := db.Query(ctx, query, append(args, limit, offset)...)
	if err != nil {
		return WrongPage{}, err
	}

	out := WrongPage{Rows: make([]WrongRow, 0, len(rows.Values)), Total: total}
	for _, row := range rows.Values {
		getS := func(i int) string {
			if v, ok := row[i].(string); ok {
				return v
			}
			return ""
		}
		getI := func(i int) int64 {
			if v, ok := row[i].(int64); ok {
				return v
			}
			return 0
		}
		getF := func(i int) float64 {
			if v, ok := row[i].(float64); ok {
				return v
			}
			return 0
		}
		out.Rows = append(out.Rows, WrongRow{
			ID: getS(0), Word: getS(1), PhoneticUK: getS(2), PhoneticUS: getS(3), Pos: getS(4), PosLabel: getS(5),
			Meaning: getS(6), Translation: getS(7), IsPhrase: getI(8), Rank: getI(9), Sources: getI(10),
			Difficulty: getI(11), Frequency: getF(12), WrongCount: getI(13), CorrectStreak: getI(14),
			Mastered: getI(15), Selected: getS(16), LastAt: getI(17), AnalysisJSON: getS(18), AnalysisSource: getS(19),
		})
	}
	return out, nil
}

// Summary reads the desktop learning summary with native SQLite.
func (DesktopService) Summary(ctx context.Context) (core.Summary, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return core.Summary{}, err
	}
	db, err := sqlite.Open(ctx, filepath.Join(dir, "ciyu.db"), sqlite.OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		return core.Summary{}, err
	}
	defer db.Close()

	req := core.SummaryRequest{Today: time.Now().Format("2006-01-02")}
	if rows, err := db.Query(ctx, "SELECT COUNT(*) FROM words"); err == nil && len(rows.Values) > 0 {
		if n, ok := rows.Values[0][0].(int64); ok {
			req.Total = int(n)
		}
	}
	if rows, err := db.Query(ctx, "SELECT word_id, seen_count, correct_count, wrong_count, correct_streak, mastered FROM progress"); err == nil {
		for _, row := range rows.Values {
			getInt := func(i int) int64 {
				if n, ok := row[i].(int64); ok {
					return n
				}
				return 0
			}
			req.Progress = append(req.Progress, core.Progress{
				WordID: stringValue(row[0]), SeenCount: int(getInt(1)), CorrectCount: int(getInt(2)),
				WrongCount: int(getInt(3)), Streak: int(getInt(4)), Mastered: getInt(5) != 0,
			})
		}
	}
	if rows, err := db.Query(ctx, "SELECT word_id, wrong_count, correct_streak, mastered FROM wrong_words"); err == nil {
		for _, row := range rows.Values {
			getInt := func(i int) int64 {
				if n, ok := row[i].(int64); ok {
					return n
				}
				return 0
			}
			req.Wrong = append(req.Wrong, core.Wrong{
				WordID: stringValue(row[0]), WrongCount: int(getInt(1)), CorrectStreak: int(getInt(2)), Mastered: getInt(3) != 0,
			})
		}
	}
	if rows, err := db.Query(ctx, "SELECT day, count FROM daily_log"); err == nil {
		for _, row := range rows.Values {
			count := int64(0)
			if n, ok := row[1].(int64); ok {
				count = n
			}
			req.Daily = append(req.Daily, core.Daily{Day: stringValue(row[0]), Count: int(count)})
		}
	}
	return core.Summarize(req), nil
}

// StorageInfo proves that the desktop can open ciyu.db with native SQLite.
type StorageInfo struct {
	Path     string `json:"path"`
	SQLite   string `json:"sqlite"`
	Words    int64  `json:"words"`
	Progress int64  `json:"progress"`
	Wrong    int64  `json:"wrong"`
}

func (DesktopService) StorageInfo(ctx context.Context) (StorageInfo, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return StorageInfo{}, err
	}
	path := filepath.Join(dir, "ciyu.db")
	db, err := sqlite.Open(ctx, path, sqlite.OpenOptions{ReadOnly: true, BusyTimeout: time.Second})
	if err != nil {
		return StorageInfo{}, err
	}
	defer db.Close()
	info := StorageInfo{Path: path}
	if rows, err := db.Query(ctx, "SELECT sqlite_version()"); err == nil && len(rows.Values) > 0 {
		info.SQLite, _ = rows.Values[0][0].(string)
	}
	count := func(query string) int64 {
		rows, err := db.Query(ctx, query)
		if err != nil || len(rows.Values) == 0 {
			return 0
		}
		if n, ok := rows.Values[0][0].(int64); ok {
			return n
		}
		return 0
	}
	info.Words = count("SELECT COUNT(*) FROM words")
	info.Progress = count("SELECT COUNT(*) FROM progress")
	info.Wrong = count("SELECT COUNT(*) FROM wrong_words")
	return info, nil
}

// DesktopService handles desktop-only capabilities. The page passes the
// summary card's CSS rect and viewport width; the screenshot is cropped to it.
type DesktopService struct{}

// LoadDatabase returns the current sql.js SQLite file as base64, or "".
func (DesktopService) LoadDatabase(ctx context.Context) (string, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(filepath.Join(dir, "ciyu.db"))
	if os.IsNotExist(err) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

// SaveDatabase writes the sql.js SQLite file atomically under PathUserData.
func (DesktopService) SaveDatabase(ctx context.Context, encoded string) error {
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return err
	}
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	target := filepath.Join(dir, "ciyu.db")
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

type HttpRequestParams struct {
	Method    string            `json:"method"`
	URL       string            `json:"url"`
	Headers   map[string]string `json:"headers"`
	Body      string            `json:"body"`
	TimeoutMs int               `json:"timeoutMs"`
}

type HttpResponse struct {
	Status  int               `json:"status"`
	Body    string            `json:"body"`
	Headers map[string]string `json:"headers,omitempty"`
}

// HttpRequest performs a native Go HTTP request with any method (GET/PUT/PROPFIND/MKCOL/POST),
// bypassing WebView CORS restrictions for WebDAV and OpenAPI integrations.
func (DesktopService) HttpRequest(ctx context.Context, req HttpRequestParams) (HttpResponse, error) {
	method := strings.ToUpper(strings.TrimSpace(req.Method))
	if method == "" {
		method = http.MethodGet
	}
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var bodyReader io.Reader
	if req.Body != "" {
		bodyReader = strings.NewReader(req.Body)
	}
	httpReq, err := http.NewRequestWithContext(reqCtx, method, req.URL, bodyReader)
	if err != nil {
		return HttpResponse{}, err
	}
	for k, v := range req.Headers {
		httpReq.Header.Set(k, v)
	}
	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(httpReq)
	if err != nil {
		return HttpResponse{}, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return HttpResponse{Status: resp.StatusCode}, err
	}
	headers := map[string]string{}
	for _, key := range []string{"ETag", "Last-Modified", "Content-Type"} {
		if v := resp.Header.Get(key); v != "" {
			headers[strings.ToLower(key)] = v
		}
	}
	return HttpResponse{
		Status:  resp.StatusCode,
		Body:    string(raw),
		Headers: headers,
	}, nil
}

type HttpPostRequest struct {
	URL       string            `json:"url"`
	Headers   map[string]string `json:"headers"`
	Body      string            `json:"body"`
	TimeoutMs int               `json:"timeoutMs"`
}

type HttpPostResponse struct {
	Status int    `json:"status"`
	Body   string `json:"body"`
}

// HttpPost performs a native Go HTTP POST request so OpenAPI calls bypass WebView CORS.
func (DesktopService) HttpPost(ctx context.Context, req HttpPostRequest) (HttpPostResponse, error) {
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	httpReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, req.URL, strings.NewReader(req.Body))
	if err != nil {
		return HttpPostResponse{}, err
	}
	for k, v := range req.Headers {
		httpReq.Header.Set(k, v)
	}
	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(httpReq)
	if err != nil {
		return HttpPostResponse{}, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return HttpPostResponse{Status: resp.StatusCode}, err
	}
	return HttpPostResponse{
		Status: resp.StatusCode,
		Body:   string(raw),
	}, nil
}

// SaveText asks where to save a JSON export and writes it there.
func (DesktopService) SaveText(ctx context.Context, filename, content string) (string, error) {
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Parent:      mygo.CallerWindow(ctx),
		Title:       "导出词屿学习数据",
		DefaultPath: filename,
		Filters:     []mygo.FileFilter{{Name: "JSON", Extensions: []string{"json"}}},
	})
	if err != nil || path == "" {
		return path, err
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		return "", err
	}
	return path, nil
}

func (DesktopService) CaptureStats(ctx context.Context, left, top, width, height, viewportWidth float64) (string, error) {
	win := mygo.CallerWindow(ctx)
	if win == nil {
		return "", fmt.Errorf("no calling window")
	}
	raw, err := win.CapturePage()
	if err != nil {
		return "", err
	}
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	scale := float64(img.Bounds().Dx()) / viewportWidth
	if scale <= 0 {
		return "", fmt.Errorf("invalid viewport width")
	}
	rect := image.Rect(
		max(0, int(left*scale)),
		max(0, int(top*scale)),
		min(img.Bounds().Dx(), int((left+width)*scale)),
		min(img.Bounds().Dy(), int((top+height)*scale)),
	)
	if rect.Empty() {
		return "", fmt.Errorf("empty capture rect")
	}
	out := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
	draw.Draw(out, out.Bounds(), img, rect.Min, draw.Src)

	dir, pathErr := mygo.App.Path(mygo.PathPictures)
	if pathErr != nil || dir == "" {
		dir = os.TempDir()
	}
	name := fmt.Sprintf("ciyu-stats-%d.png", time.Now().Unix())
	target := filepath.Join(dir, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	file, err := os.Create(target)
	if err != nil {
		return "", err
	}
	if err := png.Encode(file, out); err != nil {
		file.Close()
		return "", err
	}
	if err := file.Close(); err != nil {
		return "", err
	}
	// Share is implemented on macOS/Windows/iOS/Android; Linux saves the file.
	_ = mygo.Share(mygo.ShareOptions{Files: []string{target}, Text: "词屿 · 学习总结"})
	return target, nil
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}
func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func main() {
	mygo.Bind(CoreService{})
	mygo.Bind(DesktopService{})
	mygo.App.WhenReady(func() {
		mygo.NewWindow(mygo.WindowOptions{
			Title:     "词屿",
			URL:       "/",
			Width:     1100,
			Height:    760,
			MinWidth:  900,
			MinHeight: 640,
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
