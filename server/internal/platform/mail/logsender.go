package mail

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"sync"
	"time"
)

type logSender struct {
	log         *slog.Logger
	captureFile string
	mu          sync.Mutex // serializes appends to captureFile
}

// NewLog returns a development Sender that logs each message and, when
// captureFile is not empty, appends one JSON line per message to it (so e2e
// tests can read the sign-in code). It exposes message bodies by design: it
// must never run in production, where config requires Resend.
func NewLog(log *slog.Logger, captureFile string) Sender {
	return &logSender{log: log, captureFile: captureFile}
}

func (s *logSender) Send(_ context.Context, m Message) error {
	s.log.Info("mail sent", "to", m.To, "subject", m.Subject, "text", m.Text)
	if s.captureFile == "" {
		return nil
	}
	line, err := json.Marshal(struct {
		From    string `json:"from,omitempty"`
		To      string `json:"to"`
		Subject string `json:"subject"`
		Text    string `json:"text"`
		HTML    string `json:"html"`
		At      string `json:"at"`
	}{m.From, m.To, m.Subject, m.Text, m.HTML, time.Now().UTC().Format(time.RFC3339Nano)})
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := os.OpenFile(s.captureFile, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("mail capture: %w", err)
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		_ = f.Close()
		return fmt.Errorf("mail capture: %w", err)
	}
	return f.Close()
}
