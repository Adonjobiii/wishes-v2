require('dotenv').config();
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { Server } = require('socket.io');
const sqlite3 = require('sqlite3').verbose();
const { initScheduler, runAutomation } = require('./scheduler');

const PORT = process.env.PORT || 3001;

// Database Setup
const db = new sqlite3.Database('./database.sqlite');
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        empId TEXT,
        name TEXT,
        email TEXT,
        mobile TEXT,
        dob TEXT,
        doj TEXT
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS message_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        emp_name TEXT,
        message_type TEXT,
        status TEXT,
        error_details TEXT,
        timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
});

// Email Transporter Configuration (using Gmail)
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// Initialize background scheduler
// (Moved to bottom of file after io initialization)

const MIME_TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.woff': 'application/font-woff',
    '.ttf': 'application/font-ttf',
    '.eot': 'application/vnd.ms-fontobject',
    '.otf': 'application/font-otf',
    '.wasm': 'application/wasm'
};

const server = http.createServer((req, res) => {
    // CORS Headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    console.log(`\n--- Incoming Request: ${req.method} ${req.url} ---`);

    // Health Check
    if (req.url.startsWith('/ping')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('pong');
        return;
    }

    if (req.url.startsWith('/health')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'ok',
            whatsappConfigured: Boolean(process.env.WHATSAPP_API_KEY && process.env.WHATSAPP_API_KEY !== 'your_actual_api_key_here'),
            emailConfigured: Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS)
        }));
        return;
    }

    // API Endpoint for WhatsApp
    if (req.url.startsWith('/send-whatsapp')) {
        if (req.method !== 'POST') {
            res.writeHead(405, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Method Not Allowed' }));
        }
        let body = '';
        let bodyTooLarge = false;
        req.on('data', chunk => {
            body += chunk.toString();
            if (body.length > 1024 * 1024) {
                bodyTooLarge = true;
                res.writeHead(413, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Payload too large' }));
                req.destroy();
            }
        });
        req.on('end', () => {
            if (bodyTooLarge) return;
            try {
                const data = JSON.parse(body);
                const apiKey = process.env.WHATSAPP_API_KEY || '';
                
                console.log(`Target Mobile: ${data.to}`);

                if (!data.to) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    return res.end(JSON.stringify({ error: 'Missing "to" number' }));
                }

                // Format the payload according to GreenAds/Telinfy protocol
                const postData = JSON.stringify({
                    to: String(data.to).startsWith('+') ? String(data.to) : '+' + String(data.to),
                    templateName: data.templateName || "YOUR_TEMPLATE_NAME",
                    language: data.language || process.env.WHATSAPP_TEMPLATE_LANG || "en_US",
                    header: data.header || null,
                    body: data.templateBody || null,
                    button: null
                });

                const options = {
                    hostname: 'api.telinfy.net',
                    path: '/gagp/whatsapp/templates/message',
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Api-Key': apiKey, 
                        'Content-Length': Buffer.byteLength(postData)
                    }
                };

                console.log(`📤 Sending to Telinfy: ${postData}`);

                const proxyReq = https.request(options, (proxyRes) => {
                    let responseBody = '';
                    proxyRes.on('data', d => { responseBody += d; });
                    proxyRes.on('end', () => {
                        console.log(`📥 Telinfy Response (${proxyRes.statusCode}): ${responseBody}`);
                        const status = (proxyRes.statusCode >= 200 && proxyRes.statusCode < 300) ? 'Success' : 'Failed';
                        db.run(`INSERT INTO message_logs (emp_name, message_type, status, error_details) VALUES (?, ?, ?, ?)`,
                            [data.to, 'WhatsApp (Manual)', status, status === 'Failed' ? responseBody : ''],
                            function(err) {
                                if (!err && typeof io !== 'undefined') {
                                    db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (err, rows) => {
                                        if (!err) io.emit('logs_updated', rows);
                                    });
                                }
                            }
                        );
                        res.writeHead(proxyRes.statusCode, { 'Content-Type': 'application/json' });
                        res.end(responseBody);
                    });
                });

                proxyReq.on('error', (e) => {
                    db.run(`INSERT INTO message_logs (emp_name, message_type, status, error_details) VALUES (?, ?, ?, ?)`,
                        [data.to, 'WhatsApp (Manual)', 'Failed', e.message],
                        function(err) {
                            if (!err && typeof io !== 'undefined') {
                                db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (err, rows) => {
                                    if (!err) io.emit('logs_updated', rows);
                                });
                            }
                        }
                    );
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: e.message }));
                });

                proxyReq.write(postData);
                proxyReq.end();
            } catch (err) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Invalid JSON' }));
            }
        });
        return;
    }

    // Email Endpoint
    if (req.url.startsWith('/send-email')) {
        if (req.method !== 'POST') {
            res.writeHead(405, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Method Not Allowed' }));
        }
        let body = '';
        let bodyTooLarge = false;
        req.on('data', chunk => {
            body += chunk.toString();
            if (body.length > 1024 * 1024) {
                bodyTooLarge = true;
                res.writeHead(413, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Payload too large' }));
                req.destroy();
            }
        });
        req.on('end', async () => {
            if (bodyTooLarge) return;
            try {
                const data = JSON.parse(body);
                
                if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
                    res.writeHead(500, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'EMAIL_USER or EMAIL_PASS not configured in .env' }));
                    return;
                }

                console.log(`✉️ Sending Email to: ${data.to}`);
                
                const mailOptions = {
                    from: `"Mary Queen's Mission Hospital" <${process.env.EMAIL_USER}>`,
                    to: data.to,
                    subject: data.subject,
                    html: data.html
                };

                const info = await transporter.sendMail(mailOptions);
                console.log(`✅ Email sent successfully: ${info.messageId}`);
                
                db.run(`INSERT INTO message_logs (emp_name, message_type, status, error_details) VALUES (?, ?, ?, ?)`,
                    [data.to, 'Email (Manual)', 'Success', ''],
                    function(err) {
                        if (!err && typeof io !== 'undefined') {
                            db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (err, rows) => {
                                if (!err) io.emit('logs_updated', rows);
                            });
                        }
                    }
                );

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: true, messageId: info.messageId }));
            } catch (err) {
                console.error(`❌ Email sending failed:`, err);
                db.run(`INSERT INTO message_logs (emp_name, message_type, status, error_details) VALUES (?, ?, ?, ?)`,
                    [data.to, 'Email (Manual)', 'Failed', err.message],
                    function(e) {
                        if (!e && typeof io !== 'undefined') {
                            db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (e2, rows) => {
                                if (!e2) io.emit('logs_updated', rows);
                            });
                        }
                    }
                );
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
        });
        return;
    }

    if (req.url.startsWith('/trigger-wishes')) {
        if (req.method !== 'POST') {
            res.writeHead(405, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ error: 'Method Not Allowed' }));
        }

        try {
            runAutomation(db, transporter, io, true); // From scheduler.js
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, message: 'Automation triggered on the backend.' }));
        } catch (err) {
            console.error(err);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    // Static File Serving (allowlisted public assets only)
    const parsedUrl = new URL(req.url, 'http://localhost');
    let reqPath = decodeURIComponent(parsedUrl.pathname);
    if (reqPath === '/') reqPath = '/index.html';

    const PUBLIC_FILES = new Set(['/index.html', '/app.js', '/style.css', '/hospital_logo.png', '/zylarq.png']);
    if (!PUBLIC_FILES.has(reqPath)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Forbidden');
    }

    const filePath = path.resolve(__dirname, '.' + reqPath);
    if (!filePath.startsWith(path.resolve(__dirname) + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Forbidden');
    }

    const extname = String(path.extname(filePath)).toLowerCase();
    const contentType = MIME_TYPES[extname] || 'application/octet-stream';

    fs.readFile(filePath, (error, content) => {
        if (error) {
            if (error.code === 'ENOENT') {
                res.writeHead(404);
                res.end('File not found');
            } else {
                res.writeHead(500);
                res.end('Sorry, check with the site admin for error: ' + error.code + ' ..\n');
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

// Setup Socket.IO for Real-Time Sync
const io = new Server(server, { cors: { origin: '*' } });

io.on('connection', (socket) => {
    console.log('New client connected:', socket.id);
    
    // Send initial data to the newly connected client
    db.all('SELECT * FROM employees ORDER BY CAST(empId AS INTEGER) ASC, empId ASC', [], (err, rows) => {
        if (!err) socket.emit('initial_data', rows);
    });

    db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (err, rows) => {
        if (!err) socket.emit('logs_updated', rows);
    });

    socket.on('add_employee', (emp) => {
        db.run(`INSERT INTO employees (empId, name, email, mobile, dob, doj) VALUES (?, ?, ?, ?, ?, ?)`,
            [emp.empId, emp.name, emp.email, emp.mobile, emp.dob, emp.doj],
            function(err) {
                if (!err) broadcastUpdate();
            }
        );
    });

    socket.on('update_employee', (emp) => {
        db.run(`UPDATE employees SET empId = ?, name = ?, email = ?, mobile = ?, dob = ?, doj = ? WHERE id = ?`,
            [emp.empId, emp.name, emp.email, emp.mobile, emp.dob, emp.doj, emp.id],
            function(err) {
                if (!err) broadcastUpdate();
            }
        );
    });

    socket.on('delete_employee', (id) => {
        db.run(`DELETE FROM employees WHERE id = ?`, id, function(err) {
            if (!err) broadcastUpdate();
        });
    });

    socket.on('batch_import', (employeesList) => {
        if (!Array.isArray(employeesList)) {
            console.error('Invalid batch_import payload: expected array');
            return;
        }
        console.log(`Received batch_import with ${employeesList.length} employees`);
        db.serialize(() => {
            db.run("BEGIN TRANSACTION");
            db.run("DELETE FROM employees", (delErr) => {
                if (delErr) {
                    console.error("Error clearing employees:", delErr);
                    db.run("ROLLBACK");
                    return;
                }
                const stmt = db.prepare(`INSERT INTO employees (empId, name, email, mobile, dob, doj) VALUES (?, ?, ?, ?, ?, ?)`);
                let insertErr = null;
                for (const emp of employeesList) {
                    stmt.run(emp.empId, emp.name, emp.email, emp.mobile, emp.dob, emp.doj, (err) => {
                        if (err && !insertErr) insertErr = err;
                    });
                }
                stmt.finalize((finErr) => {
                    if (insertErr || finErr) {
                        console.error("Error inserting employees:", insertErr || finErr);
                        db.run("ROLLBACK");
                        return;
                    }
                    db.run("COMMIT", (err) => {
                        if (err) {
                            console.error("Error committing:", err);
                            db.run("ROLLBACK");
                            return;
                        }
                        broadcastUpdate();
                    });
                });
            });
        });
    });

    socket.on('clear_all', () => {
        db.run('DELETE FROM employees', function(err) {
             if (!err) broadcastUpdate();
        });
    });

    function broadcastUpdate() {
        db.all('SELECT * FROM employees ORDER BY CAST(empId AS INTEGER) ASC, empId ASC', [], (err, rows) => {
            if (!err) io.emit('data_updated', rows);
        });
    }

    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

initScheduler(db, transporter, io);

server.listen(PORT, () => {
    console.log(`🚀 WishFlow Server (with Real-Time Sync) running at http://localhost:${PORT}`);
    console.log(`Frontend: http://localhost:${PORT}/index.html`);
});
