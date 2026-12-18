export function verificationEmail({ code, email }: { code: string; email: string }): { subject: string; html: string; text: string } {
  const subject = "Verify your email — Clouds.exchange";
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Verify your email</title>
</head>
<body style="margin:0;padding:0;background:#050608;font-family:Inter,system-ui,sans-serif;color:#e8eaed;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table width="100%" style="max-width:480px;background:#0a0b10;border:1px solid #1f2024;border-radius:16px;overflow:hidden;" role="presentation">
          <tr>
            <td align="center" style="padding:32px 24px;background:#0a0b10;">
              <table role="presentation">
                <tr>
                  <td style="width:48px;height:48px;background:#1a1a2e;border-radius:12px;display:inline-block;" align="center">
                    <span style="color:#3b82f6;font-size:24px;line-height:1;">🔐</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:32px 24px;">
              <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#e8eaed;letter-spacing:-0.02em;">Verify your email</h1>
              <p style="margin:0 0 24px;font-size:14px;color:#94a3b8;line-height:1.6;">Enter this code to verify your email address for Clouds.exchange:</p>
              <table style="margin:0 auto;" role="presentation">
                <tr>
                  <td style="background:#050608;border:1px solid #1f2024;border-radius:12px;padding:16px;" align="center">
                    <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#3b82f6;font-family:monospace;">${code}</span>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;font-size:12px;color:#64748b;line-height:1.6;">This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px;border-top:1px solid #1f2024;">
              <p style="margin:0;font-size:11px;color:#64748b;">Clouds.exchange — Non-custodial trading terminal<br/>contact@clouds.exchange</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
  const text = `Verify your email — Clouds.exchange\n\nYour verification code is: ${code}\n\nThis code expires in 10 minutes. If you didn't request this, you can safely ignore this email.\n\nClouds.exchange — Non-custodial trading terminal\ncontact@clouds.exchange`;
  return { subject, html, text };
}

export function passwordResetEmail({ code, email }: { code: string; email: string }): { subject: string; html: string; text: string } {
  const subject = "Reset your password — Clouds.exchange";
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Reset your password</title>
</head>
<body style="margin:0;padding:0;background:#050608;font-family:Inter,system-ui,sans-serif;color:#e8eaed;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr>
      <td align="center" style="padding:40px 16px;">
        <table width="100%" style="max-width:480px;background:#0a0b10;border:1px solid #1f2024;border-radius:16px;overflow:hidden;" role="presentation">
          <tr>
            <td align="center" style="padding:32px 24px;background:#0a0b10;">
              <table role="presentation">
                <tr>
                  <td style="width:48px;height:48px;background:#1a1a2e;border-radius:12px;display:inline-block;" align="center">
                    <span style="color:#ef4444;font-size:24px;line-height:1;">🔑</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:32px 24px;">
              <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#e8eaed;letter-spacing:-0.02em;">Reset your password</h1>
              <p style="margin:0 0 24px;font-size:14px;color:#94a3b8;line-height:1.6;">Enter this code to reset your Clouds.exchange password:</p>
              <table style="margin:0 auto;" role="presentation">
                <tr>
                  <td style="background:#050608;border:1px solid #1f2024;border-radius:12px;padding:16px;" align="center">
                    <span style="font-size:32px;font-weight:700;letter-spacing:8px;color:#ef4444;font-family:monospace;">${code}</span>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0;font-size:12px;color:#64748b;line-height:1.6;">This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px;border-top:1px solid #1f2024;">
              <p style="margin:0;font-size:11px;color:#64748b;">Clouds.exchange — Non-custodial trading terminal<br/>contact@clouds.exchange</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
  const text = `Reset your password — Clouds.exchange\n\nYour password reset code is: ${code}\n\nThis code expires in 10 minutes. If you didn't request this, you can safely ignore this email.\n\nClouds.exchange — Non-custodial trading terminal\ncontact@clouds.exchange`;
  return { subject, html, text };
}
