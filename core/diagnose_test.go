package core

import (
	"math"
	"testing"
	"time"
)

// 分层顺序是 A→B→C→D→E，命中即停；这里逐条钉住文档第 3 节的阈值。
func TestLayerOrderAndThresholds(t *testing.T) {
	cases := []struct {
		name         string
		seen         int
		correct      int
		wrong        int
		interval     int
		acc          float64
		overdueRatio float64
		mastered     bool
		want         Layer
	}{
		{"假掌握优先于反复错", 5, 3, 3, 14, 0.6, 0, true, LayerFalseMastery},
		{"反复错-错2次", 4, 2, 2, 2, 0.5, 0, false, LayerRepeated},
		{"反复错-错1次但看过3次", 3, 2, 1, 2, 0.67, 0, false, LayerRepeated},
		{"单次脆记", 1, 1, 0, 1, 1.0, 0, false, LayerFragile},
		{"逾期待救", 3, 2, 0, 2, 0.67, 2.5, false, LayerOverdue},
		{"已稳固", 5, 5, 0, 14, 1.0, 0, true, LayerStable},
		{"普通", 2, 1, 0, 2, 0.5, 0.5, false, LayerNormal},
		{"见过1次但答错不算脆记", 1, 0, 1, 0, 0, 0, false, LayerNormal},
		{"错1次且看过2次不算反复错", 2, 1, 1, 2, 0.5, 0, false, LayerNormal},
		{"逾期比恰好2不算待救", 3, 2, 0, 2, 0.67, 2.0, false, LayerNormal},
	}
	for _, c := range cases {
		got := LayerOf(c.seen, c.correct, c.wrong, c.interval, c.acc, c.overdueRatio, c.mastered)
		if got != c.want {
			t.Errorf("%s: got %s want %s", c.name, got, c.want)
		}
	}
}

func TestEaseNeutralBelowThreeAnswers(t *testing.T) {
	if got := EaseFor(0.2, 2); got != 1.0 {
		t.Errorf("seen<3 应为中性 1.0，got %v", got)
	}
	if got := EaseFor(0.0, 5); got != 0.6 {
		t.Errorf("acc=0 应夹到下限 0.6，got %v", got)
	}
	if got := EaseFor(1.0, 5); got != 1.5 {
		t.Errorf("acc=1 应夹到上限 1.5，got %v", got)
	}
	if got := EaseFor(0.5, 10); math.Abs(got-1.0) > 1e-9 {
		t.Errorf("acc=0.5 应为 1.0，got %v", got)
	}
}

func TestSimilarityShortlistsConfusion(t *testing.T) {
	// 「多样的；不同的」与 diverse 的释义几乎相同，应被选中。
	if got := Similarity("多样的；不同的", "多样的；不同的"); got != 1.0 {
		t.Errorf("相同文本相似度应为 1，got %v", got)
	}
	if got := Similarity("星期二的", "多样的；不同的"); got >= confusionSimilarity {
		t.Errorf("无关文本不应过阈值，got %v", got)
	}
	if got := Similarity("", "任意"); got != 0 {
		t.Errorf("空文本应为 0，got %v", got)
	}
}

func buildDiagnoseRequest(now int64) DiagnoseRequest {
	words := []Word{
		{ID: "w1", Word: "prevail", Pos: "v.", Meaning: "流行；盛行", Rank: 1},
		{ID: "w2", Word: "diverse", Pos: "a.", Meaning: "多样的；不同的", Rank: 2},
		{ID: "w3", Word: "concise", Pos: "a.", Meaning: "简明的；简练的", Rank: 3},
		{ID: "w4", Word: "stable", Pos: "a.", Meaning: "稳定的", Rank: 4},
	}
	progress := []Progress{
		// 假掌握：mastered 且错 3 次
		{WordID: "w1", SeenCount: 9, CorrectCount: 6, WrongCount: 3, Mastered: true,
			Stage: 5, IntervalDays: 14, DueAt: now - 30*Day, LastResult: "wrong"},
		// 反复错
		{WordID: "w3", SeenCount: 4, CorrectCount: 2, WrongCount: 2,
			Stage: 1, IntervalDays: 1, DueAt: now - 5*Day, LastResult: "wrong"},
		// 已稳固
		{WordID: "w4", SeenCount: 6, CorrectCount: 6, WrongCount: 0, Mastered: true,
			Stage: 5, IntervalDays: 14, DueAt: now + Day, LastResult: "correct"},
	}
	wrong := []Wrong{
		{WordID: "w3", WrongCount: 2, Selected: "多样的；不同的"}, // 选了 diverse 的释义
		{WordID: "w1", WrongCount: 3, Selected: "星期二"},     // 无对应候选
	}
	return DiagnoseRequest{Words: words, Progress: progress, Wrong: wrong, Goal: 20, Now: now}
}

func TestDiagnoseCountsAndPriority(t *testing.T) {
	now := int64(1797315897693)
	report := Diagnose(revideRequest(now))

	if report.Counts.FalseMastery != 1 {
		t.Errorf("假掌握应为 1，got %d", report.Counts.FalseMastery)
	}
	if report.Counts.Repeated != 1 {
		t.Errorf("反复错应为 1，got %d", report.Counts.Repeated)
	}
	if report.Counts.Stable != 1 {
		t.Errorf("已稳固应为 1，got %d", report.Counts.Stable)
	}
	if report.Counts.Learned != 3 {
		t.Errorf("已学应为 3，got %d", report.Counts.Learned)
	}
	if report.Counts.DueNow != 2 {
		t.Errorf("到期应为 2，got %d", report.Counts.DueNow)
	}

	// 已稳固的词不得进入优先清单。
	for _, p := range report.Priority {
		if p.Layer == LayerStable {
			t.Errorf("priority 不应包含已稳固词 %s", p.Word)
		}
	}
	if len(report.Priority) == 0 || report.Priority[0].Word != "prevail" {
		t.Errorf("假掌握词应排第一，got %+v", report.Priority)
	}
}

func TestDiagnoseConfusionFiltering(t *testing.T) {
	now := int64(1797315897693)
	report := Diagnose(revideRequest(now))

	// 「多样的；不同的」应匹配到 diverse，并排除自身 concise。
	if len(report.Confusions) != 1 {
		t.Fatalf("应提取 1 组混淆，got %d", len(report.Confusions))
	}
	entry := report.Confusions[0]
	if entry.Word != "concise" {
		t.Errorf("混淆源应为 concise，got %s", entry.Word)
	}
	if entry.Candidates[0].Word != "diverse" {
		t.Errorf("首选候选应为 diverse，got %s", entry.Candidates[0].Word)
	}
	// 「星期二」没有对应词条，应计入 unresolved 而不是混淆。
	if report.Unresolved != 1 {
		t.Errorf("无候选误选应计 1，got %d", report.Unresolved)
	}
}

func TestPlanBacklog(t *testing.T) {
	// 积压 1000 词时新词配额应减半，且复习配额受上限约束。
	plan := planFor(20, DiagnoseCounts{DueNow: 1000, FalseMastery: 1, Repeated: 1, Overdue: 1})
	if plan.DailyReview > 14 {
		t.Errorf("复习配额不应超过 goal*0.7=14，got %d", plan.DailyReview)
	}
	if plan.DailyNew != 3 {
		t.Errorf("goal=20 时新词应为 (20-14)/2=3，got %d", plan.DailyNew)
	}
	if !plan.Backlogged {
		t.Error("积压 1000 应标记 backlogged")
	}

	// 无积压时回到基准配额 8/12。
	plan = planFor(20, DiagnoseCounts{DueNow: 10})
	if plan.DailyReview != 8 || plan.DailyNew != 12 {
		t.Errorf("无积压应为 8/12，got %d/%d", plan.DailyReview, plan.DailyNew)
	}
}

func TestDiagnoseWeightsOverride(t *testing.T) {
	now := int64(1797315897693)
	req := revideRequest(now)
	base := Diagnose(req)

	req.Weights = &DiagnoseWeights{Wrong: 30}
	boosted := Diagnose(req)

	if boosted.Priority[0].Score <= base.Priority[0].Score {
		t.Errorf("提高错误权重后分数应上升：base=%v boosted=%v",
			base.Priority[0].Score, boosted.Priority[0].Score)
	}
}

// revideRequest 是测试用构造器的别名，避免与 build 重名冲突。
func revideRequest(now int64) DiagnoseRequest { return buildDiagnoseRequest(now) }

// 性能护栏：真实规模数据（2112 progress / 553 wrong / 6180 词）上的诊断
// 曾经因为 map 哈希占到 70% 耗时，优化后约 40ms。这里只防回归到秒级。
func TestDiagnosePerformanceGuard(t *testing.T) {
	if testing.Short() {
		t.Skip("skip perf guard in -short")
	}
	words := make([]Word, 0, 6180)
	for i := 0; i < 6180; i++ {
		words = append(words, Word{
			ID:      "w" + itoa(i),
			Word:    "word" + itoa(i),
			Meaning: synthMeaning(i),
			Rank:    i + 1,
		})
	}
	progress := make([]Progress, 0, 2112)
	for i := 0; i < 2112; i++ {
		progress = append(progress, Progress{
			WordID: "w" + itoa(i), SeenCount: 1 + i%5, CorrectCount: 1, WrongCount: i % 4,
			Stage: 1, IntervalDays: 1, DueAt: int64(i) * Day,
		})
	}
	wrong := make([]Wrong, 0, 553)
	for i := 0; i < 553; i++ {
		wrong = append(wrong, Wrong{
			WordID: "w" + itoa(i), WrongCount: 1 + i%5, Selected: synthMeaning(i + 3),
		})
	}
	req := DiagnoseRequest{Words: words, Progress: progress, Wrong: wrong, Goal: 20, Now: 1797315897693}

	start := time.Now()
	report := Diagnose(req)
	elapsed := time.Since(start)
	// 护栏只为发现数量级退化（历史上出现过 357ms → 秒级的问题），
	// 不用于比较机器性能。
	if elapsed > 1500*time.Millisecond {
		t.Fatalf("全量诊断耗时 %v，已明显退化", elapsed)
	}
	t.Logf("全量诊断耗时 %v", elapsed)
	if report.Counts.Learned != 2112 {
		t.Fatalf("learned 应为 2112，got %d", report.Counts.Learned)
	}
	if len(report.Confusions) == 0 {
		t.Fatal("应能提取混淆候选")
	}
}

func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}

// synthMeaning makes a distinct short Chinese meaning so the confusion scan
// does not degenerate into matching thousands of identical strings.
func synthMeaning(i int) string {
	parts := []string{"的", "；", "性", "力", "感", "度", "化", "者", "事", "物"}
	var b []byte
	v := i*7919 + 13
	for k := 0; k < 4; k++ {
		b = append(b, []byte(parts[v%len(parts)])...)
		v /= 10
		if v == 0 {
			v = i + k*31 + 7
		}
	}
	return string(b)
}

// 进度里有词库查不到的行（旧词库、导入残留）时，已学数不能少算：
// 这些行仍然有作答记录，只是没有词条内容可展示。
func TestDiagnoseLearnedCountsOrphanRows(t *testing.T) {
	now := int64(1797315897693)
	req := DiagnoseRequest{
		Words: []Word{{ID: "a", Word: "apple", Meaning: "苹果", Rank: 1}},
		Progress: []Progress{
			{WordID: "a", SeenCount: 1, CorrectCount: 1, Stage: 1, IntervalDays: 1, DueAt: now + Day},
			{WordID: "gone", SeenCount: 2, CorrectCount: 1, WrongCount: 1, Stage: 1, IntervalDays: 1, DueAt: now},
		},
		Goal: 20,
		Now:  now,
	}
	report := Diagnose(req)
	if report.Counts.Learned != 2 {
		t.Fatalf("learned = %d, want 2", report.Counts.Learned)
	}
	if report.Counts.Total != 1 {
		t.Fatalf("total = %d, want 1", report.Counts.Total)
	}
	// 查不到词条的行不进入分层桶，避免出现空词条的优先项
	if got := report.Counts.FalseMastery + report.Counts.Repeated + report.Counts.Fragile + report.Counts.Overdue + report.Counts.Stable + report.Counts.Normal; got != 1 {
		t.Fatalf("分层合计 = %d, want 1", got)
	}
}

// 快照本身可能缺字段（老备份、手工改过的 JSON）。这些输入不能让 core 崩溃，
// 也不能算出负数或 NaN 之类的不可展示值。
func TestDiagnoseSurvivesDegenerateSnapshot(t *testing.T) {
	now := int64(1797315897693)
	req := DiagnoseRequest{
		Words: []Word{
			{ID: "w0", Word: "zero", Meaning: "", Rank: 0},
			{ID: "w1", Word: "neg", Meaning: "负数", Rank: -5},
		},
		Progress: []Progress{
			{WordID: "w0", DueAt: -1, IntervalDays: -2, SeenCount: 0},
			{WordID: "w1", DueAt: 0, IntervalDays: 0, SeenCount: 3, CorrectCount: 5, WrongCount: 9},
		},
		Wrong: []Wrong{{WordID: "w1", WrongCount: 0, Selected: "   "}},
		Now:   now,
	}
	report := Diagnose(req)
	if report.Counts.Learned != 2 {
		t.Fatalf("learned = %d", report.Counts.Learned)
	}
	for _, item := range report.Priority {
		if math.IsNaN(item.OverdueRatio) || math.IsInf(item.OverdueRatio, 0) {
			t.Fatalf("overdueRatio 不是有限值：%v", item.OverdueRatio)
		}
	}
	if math.IsNaN(report.Metrics.Acc) || math.IsNaN(report.Metrics.AvgSeen) {
		t.Fatalf("metrics 含 NaN：%+v", report.Metrics)
	}
	// 空白 selected 不应产生混淆记录
	if len(report.Confusions) != 0 || report.Unresolved != 0 {
		t.Fatalf("空白 selected 不该进入混淆统计：%d / %d", len(report.Confusions), report.Unresolved)
	}
}

// 配额在极端目标下的边界：goal=1 时复习至少 1 个、新词不能为负；
// 大量到期也不能把复习配额顶到超过 goal。
func TestPlanQuotasEdges(t *testing.T) {
	cases := []struct {
		goal  int
		due   int
		wantR int
		wantN int
	}{
		{1, 0, 1, 0},
		{1, 500, 1, 0},
		{20, 0, 8, 12},
		{20, 5000, 14, 3}, // 70% 上限，积压阈值以上新词减半
		{30, 0, 12, 18},
	}
	for _, c := range cases {
		plan := planFor(c.goal, DiagnoseCounts{DueNow: c.due})
		if plan.DailyReview != c.wantR || plan.DailyNew != c.wantN {
			t.Errorf("goal=%d due=%d -> review=%d new=%d, want %d/%d", c.goal, c.due, plan.DailyReview, plan.DailyNew, c.wantR, c.wantN)
		}
		if plan.DailyReview < 0 || plan.DailyNew < 0 {
			t.Errorf("配额出现负数：%+v", plan)
		}
	}
}
