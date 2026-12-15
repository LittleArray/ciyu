//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"ciyu"
)

type envelope struct {
	OK    bool   `json:"ok"`
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
}

func reply(data any, err error) string {
	out := envelope{OK: err == nil, Data: data}
	if err != nil {
		out.Error = err.Error()
	}
	raw, _ := json.Marshal(out)
	return string(raw)
}

func invoke(this js.Value, args []js.Value) any {
	if len(args) < 2 {
		return reply(nil, &jsonError{"invoke(method, payloadJSON) needs two arguments"})
	}
	method := args[0].String()
	payload := args[1].String()
	switch method {
	case "version":
		return reply(map[string]string{"version": "0.1.0", "core": "ciyu"}, nil)
	case "selectSession":
		var req core.SelectRequest
		if err := json.Unmarshal([]byte(payload), &req); err != nil {
			return reply(nil, err)
		}
		return reply(core.Select(req), nil)
	case "summary":
		var req core.SummaryRequest
		if err := json.Unmarshal([]byte(payload), &req); err != nil {
			return reply(nil, err)
		}
		return reply(core.Summarize(req), nil)
	case "answer":
		var req core.AnswerRequest
		if err := json.Unmarshal([]byte(payload), &req); err != nil {
			return reply(nil, err)
		}
		return reply(core.Answer(req), nil)
	case "diagnose":
		var req core.DiagnoseRequest
		if err := json.Unmarshal([]byte(payload), &req); err != nil {
			return reply(nil, err)
		}
		return reply(core.Diagnose(req), nil)
	default:
		return reply(nil, &jsonError{"unknown method: " + method})
	}
}

type jsonError struct{ message string }

func (e *jsonError) Error() string { return e.message }

func main() {
	js.Global().Set("CiyuCore", js.ValueOf(map[string]any{
		"invoke": js.FuncOf(invoke),
	}))
	select {}
}
