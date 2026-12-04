import { env } from "../config/env.js";

export function isMailConfigured() {
  return Boolean(process.env.SMTP_HOST || process.env.RESEND_API_KEY);
}

export async function sendMail({ to, subject, html }) {
  if (!isMailConfigured()) return { skipped: true };
  if (process.env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.SMTP_FROM || "noreply@shopease.local", to, subject, html }),
    });
    if (!res.ok) throw new Error(`Resend failed: ${res.status}`);
    return res.json();
  }
  // SMTP via nodemailer not installed; skip
  return { skipped: true, reason: "nodemailer not installed" };
}
