"""Gmail SMTP email delivery for account verification and password reset."""

from __future__ import annotations

import logging
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from html import escape

from app.config import get_settings

log = logging.getLogger("uvicorn.error")


def _send_email(to_email: str, subject: str, text_body: str, html_body: str) -> bool:
    """Send an email via Gmail SMTP. Returns True if sent, False if SMTP is unconfigured (logged instead)."""
    s = get_settings()
    if not s.smtp_username or not s.smtp_password:
        log.warning(
            "SMTP_USERNAME/SMTP_PASSWORD not configured in backend/.env. "
            "Email to %s NOT sent via Gmail. Subject: %s\n%s",
            to_email,
            subject,
            text_body,
        )
        return False

    from_addr = s.smtp_from_email or s.smtp_username
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{s.smtp_from_name} <{from_addr}>"
    msg["To"] = to_email
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=20) as server:
        server.ehlo()
        server.starttls()
        server.ehlo()
        server.login(s.smtp_username, s.smtp_password.replace(" ", ""))
        server.sendmail(from_addr, [to_email], msg.as_string())
    return True


def _button_email_html(title: str, intro: str, button_label: str, action_url: str, footer: str) -> str:
    safe_url = escape(action_url, quote=True)
    return f"""<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr>
        <td align="center">
          <table role="presentation" width="520" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;padding:32px;">
            <tr>
              <td>
                <h2 style="margin:0 0 12px;font-size:20px;color:#111827;">{escape(title)}</h2>
                <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#374151;">{escape(intro)}</p>
                <p style="margin:0 0 24px;">
                  <a href="{safe_url}"
                     style="display:inline-block;background:#1f7a63;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 28px;border-radius:8px;">
                    {escape(button_label)}
                  </a>
                </p>
                <p style="margin:0 0 10px;font-size:13px;color:#6b7280;">
                  Or copy and paste this link into your browser:
                </p>
                <p style="margin:0 0 20px;font-size:12px;word-break:break-all;color:#1f7a63;">
                  <a href="{safe_url}" style="color:#1f7a63;">{safe_url}</a>
                </p>
                <p style="margin:0;font-size:12px;color:#9ca3af;">{escape(footer)}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>"""


def send_verification_email(to_email: str, verify_url: str, app_name: str = "Assistant") -> bool:
    subject = f"Verify your Gmail for {app_name}"
    text_body = (
        f"Welcome to {app_name}!\n\n"
        f"Click the link below to verify your Gmail address and activate your account:\n"
        f"{verify_url}\n\n"
        f"This link expires in 24 hours. If you did not sign up, you can ignore this email."
    )
    html_body = _button_email_html(
        title=f"Verify your email for {app_name}",
        intro="Thanks for signing up! Click the Verify button below to confirm your Gmail address and activate your account.",
        button_label="Verify",
        action_url=verify_url,
        footer="This verification link expires in 24 hours. If you did not create this account, you can safely ignore this email.",
    )
    return _send_email(to_email, subject, text_body, html_body)


def send_password_reset_email(to_email: str, reset_url: str, app_name: str = "Assistant") -> bool:
    subject = f"Reset your password for {app_name}"
    text_body = (
        f"We received a request to reset your password for {app_name}.\n\n"
        f"Click the link below to choose a new password:\n"
        f"{reset_url}\n\n"
        f"This link expires in 1 hour. If you did not request a password reset, you can ignore this email."
    )
    html_body = _button_email_html(
        title=f"Reset your password",
        intro=f"We received a request to reset your password for {app_name}. Click the button below to set a new password.",
        button_label="Reset password",
        action_url=reset_url,
        footer="This reset link expires in 1 hour. If you did not request this, no action is needed.",
    )
    return _send_email(to_email, subject, text_body, html_body)
