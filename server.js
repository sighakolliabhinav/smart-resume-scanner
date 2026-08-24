require('dotenv').config();
const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const sqlite3 = require('sqlite3').verbose();
const { GoogleGenAI } = require('@google/genai');

const app = express();
const upload = multer({ storage: multer.memoryStorage() });
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Database Setup
const db = new sqlite3.Database('./resumes.db', (err) => {
    if (err) console.error("Database Connection Error:", err);
    else console.log("SQLite database connected successfully.");
});

db.serialize(() => {
    db.run(`
        CREATE TABLE IF NOT EXISTS candidates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            candidate_name TEXT,
            filename TEXT,
            skills TEXT,
            experience TEXT,
            education TEXT,
            job_description TEXT,
            match_score INTEGER,
            justification TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
});

// Gemini LLM Processing Function
async function processResumeWithLLM(resumeText, jobDescription) {
    const prompt = `
You are an AI Resume Screener and Technical Recruiter.
Analyze the provided candidate resume against the target job description.

Input Data:
---
[RESUME TEXT]
${resumeText}

[JOB DESCRIPTION]
${jobDescription}
---

Tasks:
1. Extract key candidate metadata: candidate_name, skills (array of string tags), experience summary, education summary.
2. Calculate match_score from 1 to 10 based on semantic alignment.
3. Provide a clear, technical justification detailing key strengths and potential gaps.

Return strictly a JSON object with this exact structure:
{
  "candidate_name": "string",
  "skills": ["string"],
  "experience": "string",
  "education": "string",
  "match_score": number,
  "justification": "string"
}
`;

    const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: { responseMimeType: 'application/json' }
    });

    return JSON.parse(response.text);
}

// REST API Endpoints
app.post('/api/screener/process', upload.single('resume'), async (req, res) => {
    try {
        const { jobDescription, rawText } = req.body;
        let candidateText = rawText || '';

        if (req.file) {
            if (req.file.mimetype === 'application/pdf') {
                // Pass custom options to avoid internal pdf-parse 'tt' reference errors
                const pdfData = await pdfParse(req.file.buffer, {
                    max: 0
                });
                candidateText = pdfData.text;
            } else {
                candidateText = req.file.buffer.toString('utf-8');
            }
        }

        if (!candidateText || !jobDescription) {
            return res.status(400).json({ error: 'Both Resume and Job Description are required.' });
        }

        const analysis = await processResumeWithLLM(candidateText, jobDescription);

        const stmt = db.prepare(`
            INSERT INTO candidates 
            (candidate_name, filename, skills, experience, education, job_description, match_score, justification)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);

        stmt.run(
            analysis.candidate_name,
            req.file ? req.file.originalname : 'Direct Text Input',
            JSON.stringify(analysis.skills),
            analysis.experience,
            analysis.education,
            jobDescription,
            analysis.match_score,
            analysis.justification,
            function (err) {
                if (err) return res.status(500).json({ error: err.message });
                res.json({ id: this.lastID, ...analysis });
            }
        );
        stmt.finalize();

    } catch (err) {
        console.error("Processing Error:", err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/candidates', (req, res) => {
    db.all(`SELECT * FROM candidates ORDER BY match_score DESC, created_at DESC`, [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const parsedRows = rows.map(row => ({ ...row, skills: JSON.parse(row.skills || '[]') }));
        res.json(parsedRows);
    });
});

// Web Application Dashboard
app.get('/', (req, res) => {
    res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Smart Resume Screener</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 20px; background: #eef2f5; color: #333; }
        .container { max-width: 1100px; margin: 0 auto; }
        h1 { text-align: center; color: #1a252f; margin-bottom: 25px; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
        .card { background: #fff; padding: 20px; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.05); }
        .form-group { margin-bottom: 15px; }
        label { display: block; font-weight: 600; margin-bottom: 5px; }
        textarea, input[type="file"] { width: 100%; padding: 10px; box-sizing: border-box; border: 1px solid #ccc; border-radius: 4px; }
        textarea { height: 90px; font-family: inherit; }
        button { background: #27ae60; color: white; border: none; padding: 12px; border-radius: 4px; cursor: pointer; font-size: 16px; width: 100%; font-weight: bold; }
        button:hover { background: #219150; }
        .badge { display: inline-block; background: #eef2f7; color: #2c3e50; border: 1px solid #cbd5e1; padding: 3px 8px; border-radius: 12px; font-size: 12px; margin: 2px; }
        .score { font-size: 22px; font-weight: bold; color: #2980b9; }
        .candidate-card { border-left: 5px solid #27ae60; margin-bottom: 15px; padding: 15px; background: #fff; border-radius: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
        .candidate-card.low { border-left-color: #e74c3c; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Smart Resume Screener</h1>
        <div class="grid">
            <div class="card">
                <h2>Screen Resume</h2>
                <form id="screenForm" enctype="multipart/form-data">
                    <div class="form-group">
                        <label>Job Description</label>
                        <textarea id="jobDescription" required placeholder="Paste job description requirements..."></textarea>
                    </div>
                    <div class="form-group">
                        <label>Upload Resume (PDF / TXT)</label>
                        <input type="file" id="resumeFile" accept=".pdf,.txt">
                    </div>
                    <div class="form-group">
                        <label>Or Paste Raw Resume Text</label>
                        <textarea id="rawText" placeholder="Paste resume text directly if no file is uploaded..."></textarea>
                    </div>
                    <button type="submit" id="submitBtn">Analyze & Match</button>
                </form>
            </div>
            <div class="card">
                <h2>Candidate Rankings & Shortlist</h2>
                <div id="candidatesList">Loading candidates...</div>
            </div>
        </div>
    </div>

    <script>
        async function loadCandidates() {
            const res = await fetch('/api/candidates');
            const data = await res.json();
            const container = document.getElementById('candidatesList');
            if(!data || data.length === 0) {
                container.innerHTML = '<p>No screened candidates stored yet.</p>';
                return;
            }
            container.innerHTML = data.map(c => \`
                <div class="candidate-card \${c.match_score < 6 ? 'low' : ''}">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <h3 style="margin:0;">\${c.candidate_name}</h3>
                        <span class="score">\${c.match_score} / 10</span>
                    </div>
                    <p style="margin: 5px 0;"><strong>File Source:</strong> \${c.filename}</p>
                    <p style="margin: 5px 0;"><strong>Experience:</strong> \${c.experience}</p>
                    <p style="margin: 5px 0;"><strong>Education:</strong> \${c.education}</p>
                    <p style="margin: 5px 0;"><strong>Extracted Skills:</strong> \${c.skills.map(s => \`<span class="badge">\${s}</span>\`).join('')}</p>
                    <p style="margin: 5px 0;"><strong>LLM Justification:</strong> \${c.justification}</p>
                </div>
            \`).join('');
        }

        document.getElementById('screenForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('submitBtn');
            btn.disabled = true;
            btn.innerText = 'Evaluating Candidate...';

            const formData = new FormData();
            formData.append('jobDescription', document.getElementById('jobDescription').value);
            formData.append('rawText', document.getElementById('rawText').value);
            const fileInput = document.getElementById('resumeFile');
            if (fileInput.files[0]) formData.append('resume', fileInput.files[0]);

            try {
                const res = await fetch('/api/screener/process', { method: 'POST', body: formData });
                if (res.ok) {
                    await loadCandidates();
                    document.getElementById('screenForm').reset();
                } else {
                    const errorData = await res.json();
                    alert('Error: ' + errorData.error);
                }
            } catch (err) {
                alert('Request failed: ' + err.message);
            } finally {
                btn.disabled = false;
                btn.innerText = 'Analyze & Match';
            }
        });

        loadCandidates();
    </script>
</body>
</html>
    `);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Smart Resume Screener server running at http://localhost:${PORT}`));

const ai = new GoogleGenAI({ 
    apiKey: 'AQ.Ab8RN6LLjcyq1gxavj6zcJOHhiSUsQOekTVbwqY9bINi0E0TtA' 
});