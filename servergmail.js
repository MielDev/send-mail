const express = require('express');
const multer = require('multer');
const nodemailer = require('nodemailer');
const pdfParse = require('pdf-parse');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage() });

// Variable globale pour suivre la progression
let progress = {
    current: 0,
    total: 0,
    percentage: 0
};

// Route pour compter les emails dans le PDF
app.post('/count-emails', upload.single('pdfFile'), async (req, res) => {
    try {
        const pdfBuffer = req.file.buffer;
        const pdfData = await pdfParse(pdfBuffer);
        const emailList = pdfData.text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,7}\b/g) || [];

        res.json({ count: emailList.length });
    } catch (error) {
        res.status(500).json({ error: "Erreur lors de l'analyse du PDF" });
    }
});

// Route SSE pour suivre la progression
app.get('/progress', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendProgress = () => {
        res.write(`data: ${JSON.stringify(progress)}\n\n`);
    };

    // Envoyer la progression toutes les secondes
    const interval = setInterval(sendProgress, 1000);

    // Nettoyer l'intervalle quand la connexion est fermée
    req.on('close', () => {
        clearInterval(interval);
    });
});

app.post('/send-emails', upload.single('pdfFile'), async (req, res) => {
    try {
        const { senderEmail, senderPassword, htmlContent } = req.body;
        const pdfBuffer = req.file.buffer;

        // Validation des entrées
        if (!senderEmail || !senderPassword || !htmlContent || !pdfBuffer) {
            return res.status(400).json({ error: 'Tous les champs sont requis' });
        }

        // Extraire les e-mails du fichier PDF
        const pdfData = await pdfParse(pdfBuffer);
        const emailList = pdfData.text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,7}\b/g);

        if (!emailList || emailList.length === 0) {
            return res.status(400).json({ error: 'Aucune adresse e-mail trouvée dans le PDF' });
        }

        // Réinitialiser la progression
        progress = {
            current: 0,
            total: emailList.length,
            percentage: 0
        };

        // Configurer le transporteur SMTP (Gmail)
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: senderEmail,
                pass: senderPassword
            }
        });

        // Vérifier la connexion SMTP
        try {
            await transporter.verify();
        } catch (error) {
            return res.status(401).json({
                error: 'Erreur d\'authentification Gmail. Vérifiez vos identifiants et autorisations'
            });
        }

        // Fonction pour envoyer les e-mails avec une pause
        async function sendEmailsSequentially(emails) {
            const results = {
                success: 0,
                failed: 0
            };

            for (let i = 0; i < emails.length; i++) {
                const mailOptions = {
                    from: senderEmail,
                    to: emails[i],
                    subject: 'Vous avez un nouveau message non lu ! 📬',
                    html: htmlContent
                };

                try {
                    await transporter.sendMail(mailOptions);
                    results.success++;
                } catch (error) {
                    results.failed++;
                    console.error(`Erreur en envoyant à ${emails[i]}: `, error);
                }

                // Mise à jour de la progression
                progress.current = i + 1;
                progress.percentage = Math.round((progress.current / progress.total) * 100);

                await new Promise(resolve => setTimeout(resolve, 500)); // Pause de 5 secondes
            }

            return results;
        }

        // Lancer l'envoi des emails en arrière-plan
        sendEmailsSequentially(emailList).then(results => {
            console.log('Envoi terminé:', results);
        });

        res.json({ message: 'Envoi des emails démarré' });

    } catch (error) {
        console.error('Erreur serveur:', error);
        res.status(500).json({ error: "Erreur serveur lors de l'envoi des e-mails" });
    }
});

app.listen(3055, () => {
    console.log('Serveur démarré sur http://localhost:3055');
});