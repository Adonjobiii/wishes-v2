const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./database.sqlite');

function getISTDate() {
    return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
}

function parseDate(dateStr) {
    if (!dateStr) return null;
    const parts = dateStr.split(/[-/.]/);
    if (parts.length !== 3) return new Date(dateStr);
    let day, month, year;
    if (parts[0].length === 4) {
        [year, month, day] = parts.map(Number);
    } else if (parts[2].length === 4) {
        [day, month, year] = parts.map(Number);
    } else {
        return new Date(dateStr);
    }
    return new Date(year, month - 1, day);
}

function isToday(dateStr) {
    const date = parseDate(dateStr);
    if (!date || isNaN(date)) return false;
    const today = getISTDate();
    return date.getDate() === today.getDate() && date.getMonth() === today.getMonth();
}

db.all("SELECT * FROM employees WHERE name LIKE '%Jaison%'", [], async (err, rows) => {
    console.log(rows);
});
