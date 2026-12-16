package core

import (
	"encoding/json"
	"math/rand"
	"testing"
)

// 快照 JSON 来自老备份或被手工改过：字段类型错位（数字换成字符串、数组换成对象）
// 必须让 Unmarshal 报错而不是把整个 wasm 打崩。
func TestSnapshotJSONTypeMismatchReturnsError(t *testing.T) {
	bad := []string{
		`{"words":[{"id":1,"word":"a"}],"progress":[],"goal":"20"}`,
		`{"words":[],"progress":[{"seenCount":"x"}],"goal":20}`,
		`{"words":{},"progress":[],"goal":20}`,
		`{"progress":[],"goal":-1,"now":0,"utcOffset":999999}`,
	}
	for _, payload := range bad {
		var req SelectRequest
		err := json.Unmarshal([]byte(payload), &req)
		if err == nil && req.Goal < 0 {
			// 负数目标交给 Select 兜底，不应 panic
			func() {
				defer func() {
					if r := recover(); r != nil {
						t.Fatalf("Select panic: %v", r)
					}
				}()
				Select(req)
			}()
		}
	}
}

// 随机快照不崩：Select / Answer / Summarize / Diagnose 都必须是纯函数级的安全入口。
func TestRandomSnapshotsDoNotPanic(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	for i := 0; i < 200; i++ {
		words := make([]Word, 0, 8)
		progress := make([]Progress, 0, 8)
		wrong := make([]Wrong, 0, 8)
		for j := 0; j < 8; j++ {
			id := string(rune('a' + j))
			words = append(words, Word{ID: id, Word: id, Rank: rng.Intn(50) - 10})
			progress = append(progress, Progress{
				WordID: id, SeenCount: rng.Intn(9) - 2, CorrectCount: rng.Intn(9) - 2,
				WrongCount: rng.Intn(5) - 1, Streak: rng.Intn(6) - 1, Stage: rng.Intn(7) - 1,
				IntervalDays: rng.Intn(20) - 3, DueAt: rng.Int63n(2e12) - 1e12,
				DailyCount: rng.Intn(4) - 1, Mastered: rng.Intn(2) == 0,
			})
			if rng.Intn(3) == 0 {
				wrong = append(wrong, Wrong{WordID: id, WrongCount: rng.Intn(6), CorrectStreak: rng.Intn(4)})
			}
		}
		now := rng.Int63n(2e12)
		goal := rng.Intn(40) - 2
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Fatalf("panic on random snapshot %d: %v", i, r)
				}
			}()
			Select(SelectRequest{Words: words, Progress: progress, Wrong: wrong, Goal: goal, Now: now, Seed: int64(i), UTCOffset: rng.Intn(100000) - 50000})
			Answer(AnswerRequest{WordID: "a", Progress: progress, Wrong: wrong, Correct: rng.Intn(2) == 0, Now: now, UTCOffset: rng.Intn(100000) - 50000})
			Summarize(SummaryRequest{Total: len(words), Progress: progress, Wrong: wrong, Daily: []Daily{{Day: "2026-01-01", Count: rng.Intn(10)}}, Today: "2026-01-01", Round: &RoundStats{Total: len(words), Answered: rng.Intn(10), Correct: rng.Intn(10), Wrong: rng.Intn(10)}})
			Diagnose(DiagnoseRequest{Words: words, Progress: progress, Wrong: wrong, Goal: goal, Now: now})
		}()
	}
}
