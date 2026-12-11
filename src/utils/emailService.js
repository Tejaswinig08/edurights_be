import nodemailer from "nodemailer";

/**
 * Checks whether SMTP email delivery is genuinely configured via server environment variables.
 * Never fabricates email delivery or falls back to unconfigured defaults.
 */
export const isEmailConfigured = () => {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
};

const getTransporter = () => {
  if (!isEmailConfigured()) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure =
    typeof process.env.SMTP_SECURE === "string"
      ? process.env.SMTP_SECURE.toLowerCase() === "true"
      : port === 465;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST.trim(),
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS,
    },
  });
};

const getFromAddress = () => {
  return process.env.EMAIL_FROM?.trim() || process.env.SMTP_USER?.trim() || "no-reply@eduright.local";
};

const COPY = {
  en: {
    verifySubject: "Verify your EduRights email address",
    verifyHeading: "Welcome to EduRights!",
    verifyBody: "Please verify your email address to activate your EduRights account. This link expires in 15 minutes.",
    verifyCta: "Verify Email",
    resetSubject: "Reset your EduRights password",
    resetHeading: "Password Reset Request",
    resetBody: "We received a request to reset your EduRights password. Use the link below within 30 minutes. If you did not request this, you can safely ignore this email.",
    resetCta: "Reset Password",
  },
  hi: {
    verifySubject: "अपना EduRights ईमेल पता सत्यापित करें",
    verifyHeading: "EduRights में आपका स्वागत है!",
    verifyBody: "अपना EduRights खाता सक्रिय करने के लिए कृपया नीचे दिए गए लिंक से अपना ईमेल सत्यापित करें। यह लिंक 15 मिनट में समाप्त हो जाएगा।",
    verifyCta: "ईमेल सत्यापित करें",
    resetSubject: "अपना EduRights पासवर्ड रीसेट करें",
    resetHeading: "पासवर्ड रीसेट अनुरोध",
    resetBody: "हमें आपका EduRights पासवर्ड रीसेट करने का अनुरोध मिला है। कृपया 30 मिनट के भीतर नीचे दिए गए लिंक का उपयोग करें।",
    resetCta: "पासवर्ड रीसेट करें",
  },
  mr: {
    verifySubject: "तुमचा EduRights ईमेल पत्ता पडताळा",
    verifyHeading: "EduRights मध्ये स्वागत आहे!",
    verifyBody: "तुमचे EduRights खाते सक्रिय करण्यासाठी कृपया खालील लिंकवर क्लिक करून ईमेल पडताळा. ही लिंक १५ मिनिटांत कालबाह्य होईल.",
    verifyCta: "ईमेल पडताळा",
    resetSubject: "तुमचा EduRights पासवर्ड रीसेट करा",
    resetHeading: "पासवर्ड रीसेट विनंती",
    resetBody: "तुमचा EduRights पासवर्ड रीसेट करण्याची विनंती मिळाली आहे. कृपया ३० मिनिटांच्या आत खालील लिंक वापरा.",
    resetCta: "पासवर्ड रीसेट करा",
  },
  es: {
    verifySubject: "Verifica tu correo en EduRights",
    verifyHeading: "¡Bienvenido a EduRights!",
    verifyBody: "Por favor verifica tu correo electrónico para activar tu cuenta de EduRights. Este enlace caduca en 15 minutos.",
    verifyCta: "Verificar Correo",
    resetSubject: "Restablece tu contraseña de EduRights",
    resetHeading: "Solicitud de restablecimiento",
    resetBody: "Recibimos una solicitud para restablecer tu contraseña de EduRights. Usa el siguiente enlace dentro de los próximos 30 minutos.",
    resetCta: "Restablecer Contraseña",
  },
};

export async function sendVerificationEmail({ to, name, verifyUrl, language = "en" }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn("Verification email not sent: SMTP environment variables are not configured.");
    return { sent: false, configured: false };
  }

  const strings = COPY[language] || COPY.en;
  const safeName = String(name || "Explorer").replace(/[<>]/g, "");

  try {
    await transporter.sendMail({
      from: getFromAddress(),
      to,
      subject: strings.verifySubject,
      text: `${strings.verifyHeading}\n\n${strings.verifyBody}\n\n${verifyUrl}\n`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="color:#065f46;margin-top:0;">${strings.verifyHeading}</h2>
        <p>Hi ${safeName},</p>
        <p>${strings.verifyBody}</p>
        <p style="margin:24px 0;"><a href="${verifyUrl}" style="background:#16a34a;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">${strings.verifyCta}</a></p>
        <p style="font-size:12px;color:#64748b;">If the button does not work, open: ${verifyUrl}</p>
      </div>`,
    });
    return { sent: true, configured: true };
  } catch (error) {
    console.error("Failed to send verification email:", error.message);
    return { sent: false, configured: true, error: error.message };
  }
}

export async function sendPasswordResetEmail({ to, name, resetUrl, language = "en" }) {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn("Password reset email not sent: SMTP environment variables are not configured.");
    return { sent: false, configured: false };
  }

  const strings = COPY[language] || COPY.en;
  const safeName = String(name || "Explorer").replace(/[<>]/g, "");

  try {
    await transporter.sendMail({
      from: getFromAddress(),
      to,
      subject: strings.resetSubject,
      text: `${strings.resetHeading}\n\n${strings.resetBody}\n\n${resetUrl}\n`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="color:#065f46;margin-top:0;">${strings.resetHeading}</h2>
        <p>Hi ${safeName},</p>
        <p>${strings.resetBody}</p>
        <p style="margin:24px 0;"><a href="${resetUrl}" style="background:#0f766e;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">${strings.resetCta}</a></p>
        <p style="font-size:12px;color:#64748b;">If the button does not work, open: ${resetUrl}</p>
      </div>`,
    });
    return { sent: true, configured: true };
  } catch (error) {
    console.error("Failed to send password reset email:", error.message);
    return { sent: false, configured: true, error: error.message };
  }
}
