package core

import "testing"

// 本轮统计必须自洽：答对 + 答错 不超过词数，已作答数落在合理区间，
// 只有存在已判分的题时才给正确率。
func TestSummarizeRound(t *testing.T) {
	cases := []struct {
		name     string
		in       *RoundStats
		wantNil  bool
		answered int
		correct  int
		wrong    int
		accuracy *int
	}{
		{name: "无进行中轮次", in: nil, wantNil: true},
		{name: "一条没答", in: &RoundStats{Total: 20}, answered: 0, correct: 0, wrong: 0, accuracy: nil},
		{name: "全对", in: &RoundStats{Total: 20, Answered: 20, Correct: 20}, answered: 20, correct: 20, wrong: 0, accuracy: ip(100)},
		{name: "全错", in: &RoundStats{Total: 20, Answered: 20, Wrong: 20}, answered: 20, correct: 0, wrong: 20, accuracy: ip(0)},
		{name: "七对十三错", in: &RoundStats{Total: 20, Answered: 20, Correct: 7, Wrong: 13}, answered: 20, correct: 7, wrong: 13, accuracy: ip(35)},
		{name: "答对+答错超过词数应被收敛", in: &RoundStats{Total: 10, Answered: 10, Correct: 8, Wrong: 8}, answered: 10, correct: 8, wrong: 2, accuracy: ip(80)},
		{name: "已作答数小于判分题数时抬到判分题数", in: &RoundStats{Total: 20, Answered: 3, Correct: 5, Wrong: 2}, answered: 7, correct: 5, wrong: 2, accuracy: ip(71)},
		{name: "负数归零", in: &RoundStats{Total: 20, Answered: -5, Correct: -1, Wrong: -3}, answered: 0, correct: 0, wrong: 0, accuracy: nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := summarizeRound(c.in)
			if c.wantNil {
				if got != nil {
					t.Fatalf("want nil, got %+v", got)
				}
				return
			}
			if got == nil {
				t.Fatal("got nil")
			}
			if got.Answered != c.answered || got.Correct != c.correct || got.Wrong != c.wrong {
				t.Fatalf("got answered=%d correct=%d wrong=%d, want %d/%d/%d",
					got.Answered, got.Correct, got.Wrong, c.answered, c.correct, c.wrong)
			}
			if c.accuracy == nil {
				if got.Accuracy != nil {
					t.Fatalf("want nil accuracy, got %d", *got.Accuracy)
				}
			} else if got.Accuracy == nil || *got.Accuracy != *c.accuracy {
				t.Fatalf("want accuracy %d, got %v", *c.accuracy, got.Accuracy)
			}
		})
	}
}

// Summarize 要原样把校验过的本轮统计带出去，且不影响累计字段。
func TestSummarizeCarriesRound(t *testing.T) {
	out := Summarize(SummaryRequest{
		Total: 100,
		Round: &RoundStats{Total: 20, Answered: 20, Correct: 7, Wrong: 13},
	})
	if out.Round == nil {
		t.Fatal("round 未透出")
	}
	if *out.Round.Accuracy != 35 {
		t.Fatalf("want 35, got %d", *out.Round.Accuracy)
	}
	if out.Correct != 0 || out.Wrong != 0 {
		t.Fatalf("累计字段不应被 round 影响: correct=%d wrong=%d", out.Correct, out.Wrong)
	}
}

func ip(v int) *int { return &v }

// 小结页是否进入、进度卡片是否收起，都应由 core 判定，前端只读结果。
func TestSummarizeRoundState(t *testing.T) {
	cases := []struct {
		name      string
		in        RoundStats
		answering bool
		complete  bool
	}{
		{name: "未开始", in: RoundStats{Total: 20}, answering: false, complete: false},
		{name: "进行中", in: RoundStats{Total: 20, Answered: 7, Correct: 5, Wrong: 2}, answering: true, complete: false},
		{name: "已完成", in: RoundStats{Total: 20, Answered: 20, Correct: 20}, answering: false, complete: true},
		{name: "零词轮次", in: RoundStats{Total: 0}, answering: false, complete: false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := summarizeRound(&c.in)
			if got.Answering != c.answering || got.Complete != c.complete {
				t.Fatalf("answering=%v complete=%v, want %v/%v",
					got.Answering, got.Complete, c.answering, c.complete)
			}
		})
	}
}
