const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const nodemailer = require('nodemailer');
const cors = require('cors');
const EventEmitter = require('events');

const app = express();
const upload = multer();
const emailEmitter = new EventEmitter();

// Configuration CORS pour accepter toutes les origines
app.use(cors({
    origin: '*',  // Autoriser toutes les origines
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Content-Disposition']
}));

// Gestion des requêtes OPTIONS (pré-vol)
app.options('*', cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Route pour compter les emails dans le PDF
app.post('/count-emails', upload.single('pdfFile'), async (req, res) => {
    try {
        const pdfBuffer = req.file.buffer;
        const pdfData = await pdfParse(pdfBuffer);
        const emailAddresses = pdfData.text.match(/[\w.-]+@[\w.-]+\.\w+/g) || [];

        res.json({
            emailCount: emailAddresses.length,
            success: true
        });
    } catch (error) {
        console.error('Erreur lors du comptage des emails:', error);
        res.status(500).json({
            success: false,
            message: "Erreur lors de la lecture du PDF"
        });
    }
});

// Route pour le suivi de la progression
app.get('/send-emails-progress', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendProgress = (progress) => {
        res.write(`data: ${JSON.stringify(progress)}\n\n`);
    };

    emailEmitter.on('progress', sendProgress);

    req.on('close', () => {
        emailEmitter.removeListener('progress', sendProgress);
    });
});

// Route principale pour l'envoi des emails
app.post('/send-emails', upload.single('pdfFile'), async (req, res) => {
    try {
        const { htmlTemplate, emailSubject, smtpHost, smtpPort, smtpUser, smtpPassword } = req.body;
        const pdfBuffer = req.file.buffer;

        // Extraire les adresses email
        const pdfData = await pdfParse(pdfBuffer);
        const emailAddresses = pdfData.text.match(/[\w.-]+@[\w.-]+\.\w+/g);

        if (!emailAddresses || emailAddresses.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Aucune adresse email trouvée dans le fichier PDF."
            });
        }

        // Configurer le transporteur SMTP
        const transporter = nodemailer.createTransport({
            host: smtpHost,
            port: parseInt(smtpPort, 10),
            secure: parseInt(smtpPort, 10) === 465,
            auth: {
                user: smtpUser,
                pass: smtpPassword,
            },
        });

        // Vérifier la configuration SMTP
        await transporter.verify();

        // Initialiser le compteur
        let emailsSent = 0;
        const totalEmails = emailAddresses.length;

        // Envoyer les emails avec suivi de progression
        for (const email of emailAddresses) {
            try {
                await transporter.sendMail({
                    from: `"${smtpUser.split('@')[0]}" <${smtpUser}>`,
                    to: email,
                    subject: emailSubject || 'Sans objet',
                    html: htmlTemplate,
                    priority: 'high',
                    headers: {
                        'X-Priority': '1',
                        'X-MSMail-Priority': 'High',
                        'Importance': 'High',
                        'X-Mailer': 'Custom Mailer',
                        'List-Unsubscribe': `<mailto:${smtpUser}?subject=unsubscribe>`,
                        'Precedence': 'bulk',
                        'X-Auto-Response-Suppress': 'OOF, AutoReply'
                    },
                    list: {
                        unsubscribe: {
                            url: `mailto:${smtpUser}?subject=unsubscribe`,
                            comment: 'Se désinscrire'
                        }
                    }
                });

                emailsSent++;

                // Émettre la progression
                emailEmitter.emit('progress', {
                    sent: emailsSent,
                    total: totalEmails,
                    currentEmail: email,
                    percentage: Math.round((emailsSent / totalEmails) * 100)
                });

                console.log(`Email envoyé à : ${email} (${emailsSent}/${totalEmails})`);

                // Pause entre chaque envoi
                await new Promise(resolve => setTimeout(resolve, 100));
            } catch (error) {
                console.error(`Erreur lors de l'envoi à ${email}:`, error);
                // Continue avec le prochain email même en cas d'erreur
            }
        }

        res.json({
            success: true,
            message: "Tous les emails ont été envoyés avec succès.",
            totalSent: emailsSent
        });
    } catch (error) {
        console.error("Erreur lors de l'envoi des mails : ", error);
        res.status(500).json({
            success: false,
            message: "Une erreur s'est produite lors de l'envoi des emails.",
            error: error.message
        });
    }
});

// Gestion des erreurs globale
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
        success: false,
        message: "Une erreur interne s'est produite.",
        error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
});

const PORT = 3056;
app.listen(PORT, () => {
    console.log(`Serveur lancé sur le port ${PORT}`);
    console.log(`Endpoints disponibles :`);
    console.log(` - POST /count-emails : Compte les emails dans le PDF`);
    console.log(` - GET /send-emails-progress : Suivi de la progression`);
    console.log(` - POST /send-emails : Envoi des emails`);
});