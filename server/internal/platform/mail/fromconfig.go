package mail

import (
	"errors"
	"log/slog"

	"todopia/server/internal/platform/config"
)

// ResendEndpoint is the production Resend API.
const ResendEndpoint = "https://api.resend.com"

// FromConfig is the sender cfg configures: Amazon SES when its three values are set, else Resend when its key is set,
// else SMTP when its host is set, else the log sender, which logs codes. config.Load already refuses
// TP_ENV=prod without one of the real senders or an explicit TP_MAIL_LOG=true; the check here makes
// it visible that the log sender never runs in production by accident, and that it says so when it
// runs there on purpose.
func FromConfig(cfg config.Config, logger *slog.Logger) (Sender, error) {
	if cfg.SESOn() {
		return NewSES(cfg.SESRegion, cfg.SESAccessKeyID, cfg.SESSecretAccessKey, cfg.MailFrom, nil,
			"https://email."+cfg.SESRegion+".amazonaws.com", nil), nil
	}
	if cfg.ResendAPIKey != "" {
		return NewResend(cfg.ResendAPIKey, cfg.MailFrom, nil, ResendEndpoint), nil
	}
	if cfg.SMTPOn() {
		return NewSMTP(SMTPConfig{
			Host: cfg.SMTP.Host, Port: cfg.SMTP.Port, Username: cfg.SMTP.Username, Password: cfg.SMTP.Password,
			TLS: SMTPTLS(cfg.SMTP.TLS), From: cfg.MailFrom,
		}), nil
	}
	if cfg.Env == "prod" {
		if !cfg.MailLog {
			return nil, errors.New("mail: the log sender must not run when TP_ENV=prod without TP_MAIL_LOG=true")
		}
		logger.Warn("mail: TP_MAIL_LOG is on: sign-in codes are written to this log; set TP_SMTP_* before others sign up")
	}
	return NewLog(logger, cfg.MailCaptureFile), nil
}

// Delivers reports whether FromConfig picks a sender that delivers mail (SES, Resend or SMTP), not the log sender.
func Delivers(cfg config.Config) bool { return cfg.SESOn() || cfg.ResendAPIKey != "" || cfg.SMTPOn() }
