const cron = require('node-cron');
const https = require('https');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────────────────────
// DATE HELPERS
// The server is an Indian PC whose system clock is already set to IST.
// All date operations use new Date() directly — no UTC offset arithmetic needed.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns { year, month (0-indexed), day } from the server's system clock.
 * On an Indian server (system time = IST) this is always correct IST date.
 */
function getSystemDateParts() {
    const d = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric', month: 'numeric', day: 'numeric'
    });
    const parts = formatter.formatToParts(d);
    const year = Number(parts.find(p => p.type === 'year').value);
    const month = Number(parts.find(p => p.type === 'month').value) - 1; // 0-indexed
    const day = Number(parts.find(p => p.type === 'day').value);
    return { year, month, day };
}

/**
 * Parses a date string in DD-MM-YYYY or YYYY-MM-DD format.
 * Returns { year, month (0-indexed), day } or null on failure.
 */
function parseDateParts(dateStr) {
    if (!dateStr) return null;

    const parts = dateStr.split(/[-/.]/);
    if (parts.length === 2) {
        let [day, month] = parts.map(Number);
        if (!isNaN(day) && !isNaN(month)) {
            return { year: new Date().getFullYear(), month: month - 1, day };
        }
    }

    if (parts.length !== 3) {
        const d = new Date(dateStr);
        if (isNaN(d)) return null;
        return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
    }

    let day, month, year;
    if (parts[0].length === 4) {
        // YYYY-MM-DD
        [year, month, day] = parts.map(Number);
    } else if (dateStr.includes('/')) {
        // M/D/YYYY (Excel US date format) — swap if first part > 12
        const [p1, p2, p3] = parts.map(Number);
        if (p1 > 12) {
            day = p1; month = p2; year = p3;
        } else {
            month = p1; day = p2; year = p3;
        }
        if (year < 100) year += (year > 50 ? 1900 : 2000);
    } else {
        // DD-MM-YYYY or DD-MM-YY
        [day, month, year] = parts.map(Number);
        if (month > 12 && day <= 12) {
            [day, month] = [month, day];
        }
        if (year < 100) {
            year += (year > 50 ? 1900 : 2000);
        }
    }

    return { year, month: month - 1, day }; // month → 0-indexed
}

/**
 * Returns true if dateStr falls on today (day + month match, year ignored).
 */
function isToday(dateStr) {
    const date = parseDateParts(dateStr);
    if (!date) return false;
    const today = getSystemDateParts();
    return date.day === today.day && date.month === today.month;
}

/**
 * Returns how many full years have elapsed since dateStr.
 */
function calculateYears(dateStr) {
    const start = parseDateParts(dateStr);
    if (!start) return 0;
    const today = getSystemDateParts();
    let years = today.year - start.year;
    const hasHappened =
        today.month > start.month ||
        (today.month === start.month && today.day >= start.day);
    return hasHappened ? years : years - 1;
}

function getOrdinal(n) {
    if (n < 0) return '';
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// WHATSAPP SENDER
// ─────────────────────────────────────────────────────────────────────────────

async function sendWhatsAppDirect(mobile, isBday, name, years) {
    if (!mobile) throw new Error('No mobile number provided');

    const apiKey = process.env.WHATSAPP_API_KEY;
    if (!apiKey || apiKey === 'your_actual_api_key_here') {
        throw new Error('API Key not configured in .env');
    }

    let cleanMobile = String(mobile).replace(/\D/g, '');
    if (cleanMobile.length === 10) cleanMobile = '91' + cleanMobile;

    const templateName = isBday ? 'wishes_1' : 'work_anniversary_3';
    const parameters   = isBday
        ? [{ type: 'text', text: name }]
        : [{ type: 'text', text: name }, { type: 'text', text: years.toString() }];

    const postData = JSON.stringify({
        to:           '+' + cleanMobile,
        templateName: templateName,
        language:     process.env.WHATSAPP_TEMPLATE_LANG || 'en_US',
        header:       null,
        body:         { parameters },
        button:       null
    });

    console.log(`📡 [Cron] Sending to Telinfy: ${postData}`);

    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'api.telinfy.net',
            path:     '/gagp/whatsapp/templates/message',
            method:   'POST',
            headers:  {
                'Content-Type':   'application/json',
                'Api-Key':        apiKey,
                'Content-Length': Buffer.byteLength(postData)
            }
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', d => { body += d; });
            res.on('end', () => {
                console.log(`📥 [Cron] Telinfy Response (${res.statusCode}): ${body}`);
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    try {
                        const parsed = JSON.parse(body);
                        if (parsed.status === 'failed' || parsed.error) {
                            reject(new Error(`API Error: ${parsed.error?.message || 'Failed to send'}`));
                        } else {
                            resolve(body);
                        }
                    } catch (e) {
                        resolve(body);
                    }
                } else {
                    reject(new Error(`API Error ${res.statusCode}: ${body}`));
                }
            });
        });

        req.on('error', reject);
        req.write(postData);
        req.end();
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// WISH PROCESSOR  (called once per employee per event type)
// ─────────────────────────────────────────────────────────────────────────────

async function withRetry(fn, retries = 2, delayMs = 2000) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastErr = err;
            if (attempt < retries) {
                await new Promise(r => setTimeout(r, delayMs * (attempt + 1)));
            }
        }
    }
    throw lastErr;
}

async function processWishBackend(emp, isBday, years, transporter, db, io) {
    const logEvent = (type, status, errorDetails = '') => {
        if (!db) return;
        db.run(
            `INSERT INTO message_logs (emp_name, message_type, status, error_details) VALUES (?, ?, ?, ?)`,
            [emp.name, type, status, errorDetails],
            function (err) {
                if (!err && io) {
                    db.all('SELECT * FROM message_logs ORDER BY timestamp DESC', [], (e, rows) => {
                        if (!e) io.emit('logs_updated', rows);
                    });
                }
            }
        );
    };

    const emailMsg = isBday
        ? `Happy Birthday, ${emp.name}! Wishing you a wonderful day filled with joy and success. Thank you for being a vital part of our institution!<br><br>- HR DEPARTMENT`
        : `Congratulations ${emp.name} on completing ${years} incredible year${years > 1 ? 's' : ''} with us! Your dedication and hard work continue to inspire the entire team. Happy ${years}${getOrdinal(years)} Work Anniversary!<br><br>- HR DEPARTMENT`;

    let waSuccess    = false;
    let emailSuccess = false;

    // 1. WhatsApp → Employee
    if (emp.mobile) {
        try {
            await sendWhatsAppDirect(emp.mobile, isBday, emp.name, years);
            waSuccess = true;
            console.log(`✅ WhatsApp sent to ${emp.name}`);
            logEvent('WhatsApp', 'Success');
        } catch (err) {
            console.error(`❌ WhatsApp failed for ${emp.name}:`, err.message);
            logEvent('WhatsApp', 'Failed', err.message);
        }
    }

    // 2. WhatsApp → Admin numbers (with delay to avoid rate-limiting)
    const adminNumbers = (process.env.ADMIN_WHATSAPP_NUMBERS || '+918921998122,+918592015955')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    for (const adminNum of adminNumbers) {
        try {
            await new Promise(r => setTimeout(r, 2000));
            await sendWhatsAppDirect(adminNum, isBday, emp.name, years);
            console.log(`✅ Admin reminder sent to ${adminNum}`);
        } catch (err) {
            console.error(`❌ Admin reminder failed (${adminNum}):`, err.message);
        }
    }

    // 3. Email → Employee + HR copy
    const cleanEmail = (emp.email || '').trim();
    const hasValidEmail = cleanEmail && !['nil', 'na', 'n/a', '-'].includes(cleanEmail.toLowerCase());
    if (hasValidEmail) {
        try {
            await transporter.sendMail({
                from:    `"Mary Queen's Mission Hospital" <${process.env.EMAIL_USER}>`,
                to:      cleanEmail,
                subject: `Happy ${isBday ? 'Birthday' : 'Anniversary'}!`,
                html:    emailMsg
            });
            await new Promise(r => setTimeout(r, 1000));
            await transporter.sendMail({
                from:    `"Mary Queen's Mission Hospital" <${process.env.EMAIL_USER}>`,
                to:      process.env.HR_EMAILS || 'hr@maryqueensmissionhospital.com, anukb1314@gmail.com',
                subject: `${emp.name}'s ${isBday ? 'Birthday' : 'Anniversary'}`,
                html:    emailMsg
            });
            emailSuccess = true;
            console.log(`✅ Email sent to ${emp.name}`);
            logEvent('Email', 'Success');
        } catch (err) {
            console.error(`❌ Email failed for ${emp.name}:`, err.message);
            logEvent('Email', 'Failed', err.message);
        }
    }

    if (!waSuccess && !emailSuccess) {
        console.error(`❌ Could not send any wish to ${emp.name}`);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// LAST-RUN GUARD  — prevents double-sending on the same day
// Stored as YYYY-MM-DD (1-indexed month, padded) for readability.
// ─────────────────────────────────────────────────────────────────────────────

const lastRunPath = path.join(__dirname, '.last_run');

function getLastRunDate() {
    try {
        return fs.readFileSync(lastRunPath, 'utf8').trim();
    } catch (e) {
        return null;
    }
}

function setLastRunDate(dateStr) {
    try {
        fs.writeFileSync(lastRunPath, dateStr, 'utf8');
    } catch (e) {
        console.error('⚠️  Failed to write .last_run file:', e.message);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN AUTOMATION RUNNER
// ─────────────────────────────────────────────────────────────────────────────

let isRunning = false;

async function runAutomation(db, transporter, io, force = false) {
    if (isRunning) {
        console.log('⚠️  Automation already running — skipping duplicate trigger.');
        return;
    }

    const today    = getSystemDateParts();
    // Build YYYY-MM-DD string with 1-indexed, zero-padded month
    const todayStr = `${today.year}-${String(today.month + 1).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;

    if (!force && getLastRunDate() === todayStr) {
        // Silent skip — already processed today
        return;
    }

    isRunning = true;
    console.log(`🚀 [${new Date().toLocaleString()}] Running automation for: ${todayStr}${force ? ' (FORCED)' : ''}`);
    
    // Write it at the start so if the server is restarted mid-run, the next cron doesn't loop
    setLastRunDate(todayStr);

    db.all('SELECT * FROM employees', [], async (err, rows) => {
        if (err) {
            console.error('❌ Failed to fetch employees:', err);
            isRunning = false;
            return;
        }

        const celebrating = rows.filter(emp => isToday(emp.dob) || isToday(emp.doj));

        if (celebrating.length === 0) {
            console.log('📅 No celebrations today.');
            isRunning = false;
            return;
        }

        // Get logs for the last 24 hours to prevent duplicates
        db.all("SELECT emp_name, message_type FROM message_logs WHERE status = 'Success' AND timestamp >= datetime('now', '-1 day')", [], async (logErr, logs) => {
            if (logErr) {
                console.error('❌ Failed to fetch message_logs:', logErr);
                isRunning = false;
                return;
            }

            try {
                const sentChannelsByName = new Map();
                for (const l of (logs || [])) {
                    if (!sentChannelsByName.has(l.emp_name)) {
                        sentChannelsByName.set(l.emp_name, new Set());
                    }
                    sentChannelsByName.get(l.emp_name).add(l.message_type);
                }

                const needsSending = celebrating.filter(emp => {
                    const sent = sentChannelsByName.get(emp.name);
                    if (!sent) return true;
                    const needsWa = Boolean(emp.mobile) && !sent.has('WhatsApp');
                    const needsEmail = Boolean(emp.email) && !sent.has('Email');
                    return needsWa || needsEmail;
                });

                if (needsSending.length === 0) {
                    console.log(`🎉 ${celebrating.length} celebration(s) found — all already successfully sent today!`);
                    return;
                }

                console.log(`🎉 ${celebrating.length} celebration(s) found — sending to ${needsSending.length} remaining...`);

                for (const emp of needsSending) {
                    const isBday       = isToday(emp.dob);
                    const years        = calculateYears(emp.doj);
                    const isAnniversary = isToday(emp.doj) && years > 0;

                    if (isBday) {
                        await withRetry(() => processWishBackend(emp, true, 0, transporter, db, io), 1, 2000);
                        await new Promise(r => setTimeout(r, 3000));
                    }
                    if (isAnniversary) {
                        await withRetry(() => processWishBackend(emp, false, years, transporter, db, io), 1, 2000);
                        await new Promise(r => setTimeout(r, 3000));
                    }
                }

                // Send Daily Summary Report to HR
                if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
                    const hrTo = process.env.HR_EMAILS || 'hr@maryqueensmissionhospital.com, anukb1314@gmail.com';
                    const summaryRows = needsSending.map(e => `<li>${e.name} (${isToday(e.dob) ? 'Birthday' : 'Anniversary'})</li>`).join('');
                    transporter.sendMail({
                        from: `"Mary Queen's Mission Hospital" <${process.env.EMAIL_USER}>`,
                        to: hrTo,
                        subject: `WishFlow Daily Summary - ${todayStr}`,
                        html: `<p>Processed <strong>${needsSending.length}</strong> celebration(s) for ${todayStr}:</p><ul>${summaryRows}</ul>`
                    }).catch(err => console.error('❌ Failed to send HR summary email:', err.message));
                }

                console.log('✅ Automation run complete.');
            } catch (runErr) {
                console.error('❌ Automation run failed:', runErr);
            } finally {
                isRunning = false;
            }
        });
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// SCHEDULER INIT
// ─────────────────────────────────────────────────────────────────────────────

function initScheduler(db, transporter, io) {
    // PRIMARY: Fire at exactly 12:00 AM IST
    cron.schedule('0 0 * * *', () => {
        console.log('⏰ [Cron] Midnight IST trigger fired.');
        runAutomation(db, transporter, io);
    }, { scheduled: true, timezone: "Asia/Kolkata" });

    // On startup: run immediately (after 5 s) in case today was missed
    setTimeout(() => {
        runAutomation(db, transporter, io);
    }, 5000);

    console.log('⏰ Scheduler ready — midnight trigger active.');
    console.log(`   Server system time: ${new Date().toLocaleString()}`);
}

module.exports = { initScheduler, runAutomation };
