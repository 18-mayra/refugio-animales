// utils/mailer.js - Envío de correos con Brevo
// (dotenv ya lo carga server.js antes de importar este archivo)

const SibApiV3Sdk = require("sib-api-v3-sdk");

const defaultClient = SibApiV3Sdk.ApiClient.instance;
defaultClient.authentications["api-key"].apiKey = process.env.BREVO_API_KEY;

const apiInstance = new SibApiV3Sdk.TransactionalEmailsApi();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Envía un correo usando Brevo
 * @param {string} para   - Email del destinatario
 * @param {string} asunto - Asunto del correo
 * @param {string} texto  - Contenido en texto plano
 * @param {string} html   - Contenido en HTML (opcional)
 * @returns {Promise<{success: boolean, messageId?: string, error?: string}>}
 */
const enviarCorreo = async (para, asunto, texto, html = null) => {
    try {
        if (!process.env.BREVO_API_KEY) {
            throw new Error("BREVO_API_KEY no está configurada");
        }
        if (!process.env.EMAIL_USER) {
            throw new Error("EMAIL_USER no está configurado");
        }
        if (typeof para !== "string" || !EMAIL_REGEX.test(para.trim())) {
            throw new Error("Destinatario inválido");
        }

        // Sin saltos de línea y con largo máximo
        const asuntoLimpio = String(asunto ?? "").replace(/[\r\n]+/g, " ").slice(0, 200);

        const sendSmtpEmail = new SibApiV3Sdk.SendSmtpEmail();
        sendSmtpEmail.to = [{ email: para.trim() }];
        sendSmtpEmail.sender = {
            email: process.env.EMAIL_USER,
            name: "Refugio de Animales"
        };
        sendSmtpEmail.subject = asuntoLimpio;

        if (html) {
            sendSmtpEmail.htmlContent = html;
            if (texto) sendSmtpEmail.textContent = texto;
        } else {
            sendSmtpEmail.textContent = texto || "";
        }

        const response = await apiInstance.sendTransacEmail(sendSmtpEmail);
        console.log(`✅ Email enviado: "${asuntoLimpio.slice(0, 40)}" - ID: ${response.messageId}`);
        return { success: true, messageId: response.messageId };
    } catch (error) {
        // El detalle completo solo va al log del servidor
        console.error("❌ Error Brevo:", error.response?.body || error.message);
        return { success: false, error: error.message };
    }
};

module.exports = enviarCorreo;