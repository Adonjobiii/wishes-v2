const sq = require('sqlite3').verbose();
const db = new sq.Database('./database.sqlite');
db.all("SELECT id, empId, name FROM employees WHERE empId = '3094'", (e, r) => {
    console.log('Duplicates found:', r);
    if (r.length > 1) {
        const keepId = r[0].id;
        const delId = r[1].id;
        db.run('DELETE FROM employees WHERE id = ?', delId, (e2) => {
            if (!e2) console.log('Deleted duplicate row id:', delId, 'kept row id:', keepId);
            else console.error(e2);
            db.close();
        });
    } else {
        console.log('No duplicate to fix');
        db.close();
    }
});
