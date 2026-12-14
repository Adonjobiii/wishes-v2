// State Management
let employees = [];
let logs = [];
let waApiKey = '';
const SCHEDULED_TIME = '00:00'; // 12:00 AM
let lastAutoRunDate = null;
let currentPage = 1;
const rowsPerPage = 20;

// Connect to WebSocket server
const socket = io();

socket.on('initial_data', (data) => {
    employees = data;
    updateDashboard();
    populateEmployeeTable();
});

socket.on('data_updated', (data) => {
    employees = data;
    updateDashboard();
    populateEmployeeTable();
});

socket.on('logs_updated', (data) => {
    logs = data;
    if (!elements.logsView.classList.contains('hidden')) {
        populateLogsTable();
    }
});

const elements = {
    csvInput: document.getElementById('csv-input'),
    csvDropZone: document.getElementById('csv-drop-zone'),
    csvStatus: document.getElementById('csv-status'),
    dataStats: document.getElementById('data-stats'),
    totalEmp: document.getElementById('total-employees'),
    clearBtn: document.getElementById('clear-data'),

    celebrationsContainer: document.getElementById('celebrations-container'),
    emptyDashboard: document.getElementById('empty-dashboard'),
    batchControls: document.getElementById('batch-controls'),
    sendAllBtn: document.getElementById('send-all-btn'),
    dateDisplay: document.getElementById('current-date-display'),
    toast: document.getElementById('toast'),

    // Management elements
    todayView: document.getElementById('today-view'),
    manageView: document.getElementById('manage-view'),
    logsView: document.getElementById('logs-view'),
    employeeListBody: document.getElementById('employee-list-body'),
    logsListBody: document.getElementById('logs-list-body'),
    employeeSearch: document.getElementById('employee-search'),
    editModal: document.getElementById('edit-modal'),
    editForm: document.getElementById('edit-employee-form'),
    addEmployeeBtn: document.getElementById('add-employee-btn'),
    closeEditModal: document.getElementById('close-edit-modal'),
    
    // Pagination
    prevPageBtn: document.getElementById('prev-page'),
    nextPageBtn: document.getElementById('next-page'),
    pageInfo: document.getElementById('page-info'),
    paginationControls: document.getElementById('pagination-controls')
};

// Initialization

document.addEventListener('DOMContentLoaded', () => {
    // ------------------------------------------------------------

    // Auto‑refresh the page at 12:00 AM IST if it stays open.
    // This ensures the dashboard reflects the new day’s celebrations.
    // ------------------------------------------------------------
// Auto‑refresh the page at 12:00 AM IST if it stays open.
// This calculation uses UTC offsets to avoid locale‑dependent parsing issues.
const scheduleMidnightRefresh = () => {
    const now = new Date();
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istMs = now.getTime() + istOffsetMs;
    const msPerDay = 24 * 60 * 60 * 1000;
    const msSinceMidnight = ((istMs % msPerDay) + msPerDay) % msPerDay;
    const msUntilMidnight = Math.max(1000, msPerDay - msSinceMidnight);
    setTimeout(() => {
        console.log('⏰ Auto‑refresh at 12:00 AM IST triggered');
        location.reload();
    }, msUntilMidnight);
};
// Removed duplicate midnight refresh logic; scheduleMidnightRefresh() handles it.

    scheduleMidnightRefresh();

    updateDateDisplay();

    updateDashboard();
    populateEmployeeTable();
    checkProxyHealth();
    initClock();

    // Entrance Animations
    gsap.from('.glass-card', { opacity: 0, y: 20, stagger: 0.2, duration: 0.8, ease: 'power3.out' });
    gsap.from('.dashboard-card', { opacity: 0, x: 20, duration: 1, delay: 0.4, ease: 'power3.out' });

    // Search event
    elements.employeeSearch.addEventListener('input', () => {
        currentPage = 1;
        populateEmployeeTable();
    });

    // Add New event
    elements.addEmployeeBtn.addEventListener('click', () => {
        openEditModal();
    });

    // Edit form submission
    elements.editForm.addEventListener('submit', (e) => {
        e.preventDefault();
        saveEmployee();
    });

    elements.closeEditModal.addEventListener('click', () => {
        elements.editModal.classList.add('modal-hidden');
    });

    const mobileInput = document.getElementById('edit-mobile');
    if (mobileInput) {
        mobileInput.addEventListener('input', function(e) {
            let val = e.target.value;
            if (!val.startsWith('+91 ')) {
                let remaining = val.replace('+91', '').replace(/\D/g, '');
                e.target.value = '+91 ' + remaining;
            } else {
                let numbersPart = val.substring(4).replace(/\D/g, '');
                e.target.value = '+91 ' + numbersPart;
            }
        });
    }

    const handleDateInput = (e) => {
        if (e.inputType === 'deleteContentBackward') return;
        let val = e.target.value.replace(/\D/g, '');
        let formatted = '';
        if (val.length > 0) formatted = val.substring(0, 2);
        if (val.length > 2) formatted += '-' + val.substring(2, 4);
        if (val.length > 4) formatted += '-' + val.substring(4, 8);
        e.target.value = formatted;
    };

    const dobInput = document.getElementById('edit-dob');
    if (dobInput) dobInput.addEventListener('input', handleDateInput);

    const dojInput = document.getElementById('edit-doj');
    if (dojInput) dojInput.addEventListener('input', handleDateInput);


    elements.prevPageBtn.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage--;
            populateEmployeeTable();
        }
    });

    elements.nextPageBtn.addEventListener('click', () => {
        const totalPages = Math.ceil(getFilteredEmployees().length / rowsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            populateEmployeeTable();
        }
    });
});

// CSV/Excel Management
elements.csvDropZone.addEventListener('click', () => elements.csvInput.click());

// Drag and drop support
elements.csvDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    elements.csvDropZone.classList.add('drag-active');
});

elements.csvDropZone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    elements.csvDropZone.classList.remove('drag-active');
});

elements.csvDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    elements.csvDropZone.classList.remove('drag-active');
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        parseFile(file);
    }
});

elements.csvInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) parseFile(file);
});

function processParsedData(data) {
    if (!data || data.length === 0) return;

    // Detect if the actual headers are inside a data row (happens if Excel has a title/blank row at the top)
    let headerMapping = null;
    let dataStartIndex = 0;

    for (let i = 0; i < Math.min(data.length, 10); i++) {
        const rowValues = Object.values(data[i]).map(v => String(v).trim().toLowerCase());
        if (rowValues.includes('emp id') || rowValues.includes('staff name') || rowValues.includes('whatsapp no.') || rowValues.includes('email id')) {
            headerMapping = data[i];
            dataStartIndex = i + 1;
            break;
        }
    }

    if (headerMapping) {
        const newData = [];
        for (let i = dataStartIndex; i < data.length; i++) {
            const oldRow = data[i];
            const newRow = {};
            for (let oldKey in oldRow) {
                const actualHeader = headerMapping[oldKey];
                if (actualHeader) {
                    newRow[actualHeader] = oldRow[oldKey];
                }
            }
            newData.push(newRow);
        }
        data = newData;
    }

    // Helper to format any date to DD-MM-YYYY
    const formatToDDMMYYYY = (dateStr) => {
        if (!dateStr) return "";
        let str = String(dateStr).trim();

        // 1. Handle Excel Serial Dates (e.g. 43101)
        if (!isNaN(str) && Number(str) > 20000) {
            const date = new Date((Number(str) - 25569) * 86400 * 1000);
            return `${String(date.getUTCDate()).padStart(2, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${date.getUTCFullYear()}`;
        }

        // 2. Handle JS Date objects
        if (dateStr instanceof Date) {
            return `${String(dateStr.getDate()).padStart(2, '0')}-${String(dateStr.getMonth() + 1).padStart(2, '0')}-${dateStr.getFullYear()}`;
        }

        // 3. String parsing
        const parts = str.split(/[-/.\s,]+/);
        if (parts.length >= 3) {
            let day, month, year;
            if (parts[0].length === 4 && !isNaN(parts[0])) { 
                year = parts[0]; month = parts[1]; day = parts[2];
            } else if (parts[2].length === 4 && !isNaN(parts[2])) { 
                day = parts[0]; month = parts[1]; year = parts[2];
            } else if (parts[2].length === 2 && !isNaN(parts[2])) {
                day = parts[0]; month = parts[1]; 
                year = Number(parts[2]) < 50 ? '20' + parts[2] : '19' + parts[2];
            }

            if (year && day && month) {
                if (isNaN(month)) {
                    const parsedStr = new Date(`${day} ${month} ${year}`);
                    if (!isNaN(parsedStr)) {
                        return `${String(parsedStr.getDate()).padStart(2, '0')}-${String(parsedStr.getMonth() + 1).padStart(2, '0')}-${parsedStr.getFullYear()}`;
                    }
                } else {
                    return `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;
                }
            }
        }
        
        // 4. Fallback for completely weird formats
        const fallback = new Date(str);
        if (!isNaN(fallback)) {
            return `${String(fallback.getDate()).padStart(2, '0')}-${String(fallback.getMonth() + 1).padStart(2, '0')}-${fallback.getFullYear()}`;
        }

        return str; 
    };

    const formatMobile = (mobileStr) => {
        if (!mobileStr) return "";
        let str = String(mobileStr).replace(/\D/g, ''); 
        if (str.length === 10) {
            return '+91 ' + str;
        } else if (str.length > 10 && str.startsWith('91')) {
            return '+91 ' + str.substring(2);
        } else if (str.length > 0) {
            return '+91 ' + str;
        }
        return "";
    };

    const newEmployees = data.map(row => {
        const normalizedRow = {};
        for (let key in row) {
            if (key) {
                normalizedRow[key.trim().toLowerCase()] = row[key] ? String(row[key]).trim() : "";
            }
        }
        
        return {
            empId: normalizedRow['emp id'] || normalizedRow['employee id'] || normalizedRow['id'] || normalizedRow['empid'] || normalizedRow['emp_id'] || normalizedRow['employee_id'] || normalizedRow['id no'] || normalizedRow['id no.'] || normalizedRow['id_no'] || "",
            name: normalizedRow['name'] || normalizedRow['employee name'] || normalizedRow['staff name'] || normalizedRow['employee'] || "",
            email: normalizedRow['email'] || normalizedRow['email address'] || normalizedRow['email id'] || "",
            mobile: formatMobile(normalizedRow['mobile'] || normalizedRow['phone'] || normalizedRow['phone number'] || normalizedRow['contact'] || normalizedRow['mobile number'] || normalizedRow['whatsapp no.'] || normalizedRow['whatsapp'] || ""),
            dob: formatToDDMMYYYY(normalizedRow['dob'] || normalizedRow['date of birth'] || normalizedRow['birthday'] || ""),
            doj: formatToDDMMYYYY(normalizedRow['doj'] || normalizedRow['date of joining'] || normalizedRow['joining date'] || normalizedRow['join date'] || "")
        };
    }).filter(emp => emp.name || emp.mobile || emp.dob || emp.doj);

    if (newEmployees.length === 0) {
        elements.csvStatus.textContent = "Error: No valid rows found. Please check column headers (Name, Mobile, DOB, DOJ).";
        return;
    }

    socket.emit('batch_import', newEmployees);
    elements.csvStatus.textContent = "Upload successful! Syncing to all devices...";
    confetti();
}

function parseFile(file) {
    elements.csvStatus.textContent = "Processing...";
    const fileName = file.name.toLowerCase();

    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
        // Read Excel File using SheetJS
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                // Grab the first sheet
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                // Convert to JSON
                const results = XLSX.utils.sheet_to_json(worksheet, { raw: false });
                processParsedData(results);
            } catch (err) {
                console.error(err);
                showToast('Error', 'Failed to parse Excel file.');
                elements.csvStatus.textContent = "Error parsing Excel file.";
            }
        };
        reader.readAsArrayBuffer(file);
    } else {
        // Read CSV File using PapaParse
        Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            complete: (results) => {
                processParsedData(results.data);
            },
            error: (err) => {
                showToast('Error', 'Failed to parse CSV file.');
                elements.csvStatus.textContent = "Error parsing CSV file.";
            }
        });
    }
}

elements.clearBtn.addEventListener('click', () => {
    if (confirm('Clear all employee data? This will clear it for all users on the network.')) {
        socket.emit('clear_all');
        elements.csvInput.value = ''; // Reset input
    }
});

// Dashboard Logic
function updateDashboard() {
    const today = new Date();
    const celebratingToday = employees.filter(emp => {
        return isToday(emp.dob) || isToday(emp.doj);
    });

    // Update Stats
    if (employees.length > 0) {
        elements.dataStats.classList.remove('hidden');
        elements.totalEmp.textContent = employees.length;
    } else {
        elements.dataStats.classList.add('hidden');
    }

    // Update List
    elements.celebrationsContainer.innerHTML = '';

    if (celebratingToday.length === 0) {
        elements.celebrationsContainer.appendChild(elements.emptyDashboard);
        elements.emptyDashboard.classList.remove('hidden');
        elements.batchControls.classList.add('hidden');
    } else {
        elements.emptyDashboard.classList.add('hidden');
        elements.batchControls.classList.remove('hidden');

        celebratingToday.forEach((emp, index) => {
            const isBday = isToday(emp.dob);
            const years = calculateYears(emp.doj);
            const isAnniversary = isToday(emp.doj) && years > 0;

            // If both, we create two separate entries or a combined one. 
            // Creating two entries is clearer for automation tracking.
            if (isBday) {
                createCelebrationItem(emp, 'birthday', 0, index);
            }
            if (isAnniversary) {
                createCelebrationItem(emp, 'anniversary', years, index + 0.5);
            }
        });
    }
}

function createCelebrationItem(emp, type, years, delay) {
    const isBday = type === 'birthday';
    const item = document.createElement('div');
    item.className = 'celebration-item';
    item.style.animationDelay = `${delay * 0.1}s`;

    item.innerHTML = `
        <div class="user-info">
            <div class="user-avatar">${(emp.name || "?").charAt(0)}</div>
            <div class="user-details">
                <h4>${emp.empId ? emp.empId + ' - ' : ''}${emp.name}</h4>
                <p>${emp.email} • ${emp.mobile}</p>
                <p style="font-size: 0.8rem; margin-top: 4px; color: var(--text-body);">🎂 ${emp.dob} &nbsp;|&nbsp; 🏢 Joined: ${emp.doj}</p>
            </div>
        </div>
        <div class="celebration-type ${isBday ? 'type-birthday' : 'type-anniversary'}">
            ${isBday ? '🎂 Birthday' : `🎊 ${years}${getOrdinal(years)} Anniversary`}
        </div>
        <div class="item-actions">
            <button class="action-btn email-btn" onclick="sendIndividualEmail('${(emp.email || '').replace(/'/g, "\\'")}', '${(emp.name || '').replace(/'/g, "\\'")}', ${isBday}, ${years})" style="background: rgba(99, 102, 241, 0.15); color: #818cf8; border-color: rgba(99, 102, 241, 0.3);">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                Mail
            </button>
            <button class="action-btn wa-btn" onclick="sendIndividualWhatsApp('${(emp.mobile || '').replace(/'/g, "\\'")}', '${(emp.name || '').replace(/'/g, "\\'")}', ${isBday}, ${years})">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
                WA
            </button>
        </div>
    `;
    elements.celebrationsContainer.appendChild(item);
}

// View Management
function switchView(view) {
    const tabs = document.querySelectorAll('.tab-link');
    tabs.forEach(tab => tab.classList.remove('active'));

    elements.todayView.classList.add('hidden');
    elements.manageView.classList.add('hidden');
    elements.logsView.classList.add('hidden');

    if (view === 'today') {
        elements.todayView.classList.remove('hidden');
        if (tabs[0]) tabs[0].classList.add('active');
        updateDashboard();
        elements.paginationControls.style.display = 'none';
    } else if (view === 'manage') {
        elements.manageView.classList.remove('hidden');
        if (tabs[1]) tabs[1].classList.add('active');
        populateEmployeeTable();
    } else if (view === 'logs') {
        elements.logsView.classList.remove('hidden');
        if (tabs[2]) tabs[2].classList.add('active');
        populateLogsTable();
        elements.paginationControls.style.display = 'none';
    }

    const viewId = view === 'today' ? '#today-view' : view === 'manage' ? '#manage-view' : '#logs-view';
    gsap.from(viewId, {
        opacity: 0,
        y: 10,
        duration: 0.4,
        ease: 'power2.out'
    });
}

// Add to elements object first
const paginationContainer = document.getElementById('pagination-controls');

function getFilteredEmployees() {
    const searchTerm = (elements.employeeSearch.value || "").toLowerCase();
    return employees.filter(emp => {
        const id = String(emp.empId || "").toLowerCase();
        const name = String(emp.name || "").toLowerCase();
        const email = String(emp.email || "").toLowerCase();
        const mobile = String(emp.mobile || "").toLowerCase();
        
        return id.includes(searchTerm) || name.includes(searchTerm) || email.includes(searchTerm) || mobile.includes(searchTerm);
    });
}

function populateEmployeeTable() {
    elements.employeeListBody.innerHTML = '';
    const filtered = getFilteredEmployees();
    
    const totalPages = Math.ceil(filtered.length / rowsPerPage) || 1;
    
    // Logic: Only show pagination if in manage view AND multiple pages exist
    const isManageView = !elements.manageView.classList.contains('hidden');
    if (isManageView && totalPages > 1) {
        elements.paginationControls.style.display = 'flex';
    } else {
        elements.paginationControls.style.display = 'none';
    }
    
    if (currentPage > totalPages) currentPage = totalPages;
    
    elements.pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    
    const start = (currentPage - 1) * rowsPerPage;
    const end = start + rowsPerPage;
    const pageData = filtered.slice(start, end);

    if (pageData.length === 0) {
        elements.employeeListBody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 2rem; color: var(--text-body);">No employees found.</td></tr>';
        return;
    }

    pageData.forEach((emp) => {
        const originalIndex = employees.indexOf(emp);
        const tr = document.createElement('tr');
        
        // Security: Mask mobile number for privacy
        const mobileStr = emp.mobile || "";
        const maskedMobile = mobileStr.length > 5 
            ? mobileStr.substring(0, 4) + '****' + mobileStr.slice(-2) 
            : mobileStr;

        tr.innerHTML = `
            <td class="col-id" style="font-weight: 700; color: var(--text-body); padding-right: 1rem;">${emp.empId || '-'}</td>
            <td class="col-emp">
                <div class="emp-profile">
                    <div class="user-avatar">${(emp.name || "?").charAt(0)}</div>
                    <span class="emp-name">${emp.name}</span>
                </div>
            </td>
            <td class="col-contact">
                <div class="contact-info">
                    <div class="contact-email">${emp.email}</div>
                    <div class="contact-phone">${maskedMobile}</div>
                </div>
            </td>
            <td class="col-date">${emp.dob}</td>
            <td class="col-date">${emp.doj}</td>
            <td class="col-actions">
                <div class="action-flex">
                    <button class="icon-btn edit-btn" onclick="openEditModal(${originalIndex})" title="Edit">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>
                    <button class="icon-btn delete-btn" onclick="deleteEmployee(${originalIndex})" title="Delete">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
                    </button>
                </div>
            </td>
        `;
        elements.employeeListBody.appendChild(tr);
    });
}

function populateLogsTable() {
    if (!elements.logsListBody) return;
    elements.logsListBody.innerHTML = '';
    
    if (logs.length === 0) {
        elements.logsListBody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 2rem; color: var(--text-body);">No logs available.</td></tr>';
        return;
    }

    logs.forEach(log => {
        const tr = document.createElement('tr');
        // Parse sqlite UTC timestamp if it doesn't end in Z
        const d = new Date(log.timestamp.endsWith('Z') ? log.timestamp : log.timestamp + 'Z');
        const dateStr = d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' });
        
        const statusColor = log.status === 'Success' ? '#10b981' : '#ef4444';
        
        tr.innerHTML = `
            <td class="col-date">${dateStr}</td>
            <td class="col-emp" style="font-weight: 500;">${log.emp_name}</td>
            <td class="col-type">${log.message_type}</td>
            <td style="color: ${statusColor}; font-weight: 600;">${log.status}</td>
            <td style="color: var(--text-body); font-size: 0.9em; max-width: 250px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${log.error_details || ''}">${log.error_details || '-'}</td>
        `;
        elements.logsListBody.appendChild(tr);
    });
}

function openEditModal(index = -1) {
    const isEdit = index > -1;
    document.getElementById('edit-index').value = index;
    const modalTitle = elements.editModal.querySelector('h3');

    if (isEdit) {
        const emp = employees[index];
        modalTitle.textContent = "Edit Employee Details";
        document.getElementById('edit-empid').value = emp.empId || '';
        document.getElementById('edit-name').value = emp.name || '';
        document.getElementById('edit-email').value = emp.email || '';
        document.getElementById('edit-mobile').value = emp.mobile || '';
        document.getElementById('edit-dob').value = emp.dob || '';
        document.getElementById('edit-doj').value = emp.doj || '';
    } else {
        modalTitle.textContent = "Add New Employee";
        elements.editForm.reset();
        if(document.getElementById('edit-empid')) document.getElementById('edit-empid').value = '';
        if(document.getElementById('edit-mobile')) document.getElementById('edit-mobile').value = '+91 ';
    }

    elements.editModal.classList.remove('modal-hidden');
    gsap.from('.edit-form-content', { scale: 0.9, opacity: 0, duration: 0.3, ease: 'back.out(1.7)' });
}

function saveEmployee() {
    const indexInput = document.getElementById('edit-index');
    const index = indexInput.value === "" ? -1 : parseInt(indexInput.value);
    
    const updatedEmp = {
        empId: document.getElementById('edit-empid') ? document.getElementById('edit-empid').value.trim() : "",
        name: document.getElementById('edit-name').value.trim(),
        email: document.getElementById('edit-email').value.trim(),
        mobile: document.getElementById('edit-mobile').value.trim(),
        dob: document.getElementById('edit-dob').value.trim(),
        doj: document.getElementById('edit-doj').value.trim()
    };

    if (!updatedEmp.name || !updatedEmp.mobile) {
        showToast('Error', 'Name and Mobile are required.');
        return;
    }

    if (index > -1 && index < employees.length) {
        updatedEmp.id = employees[index].id;
        socket.emit('update_employee', updatedEmp);
        showToast('Syncing...', 'Updating record across network...');
    } else {
        socket.emit('add_employee', updatedEmp);
        showToast('Syncing...', 'Adding record across network...');
    }

    elements.editModal.classList.add('modal-hidden');
    
    // Clear search to show the new/updated record
    elements.employeeSearch.value = '';
}

function deleteEmployee(index) {
    if (confirm(`Are you sure you want to delete ${employees[index].name}? This deletes it across the entire network.`)) {
        socket.emit('delete_employee', employees[index].id);
        showToast('Syncing...', 'Removing record across network...');
    }
}

function parseDate(dateStr) {
    if (!dateStr) return null;
    const parts = String(dateStr).split(/[-/.]/);
    
    if (parts.length === 2) {
        let [day, month] = parts.map(Number);
        if (!isNaN(day) && !isNaN(month)) {
            return new Date(new Date().getFullYear(), month - 1, day);
        }
    }

    if (parts.length !== 3) return new Date(dateStr);

    let day, month, year;
    if (parts[0].length === 4) {
        // YYYY-MM-DD format
        [year, month, day] = parts.map(Number);
    } else {
        // DD-MM-YYYY or DD-MM-YY format
        [day, month, year] = parts.map(Number);
        if (year < 100) {
            year += (year > 50 ? 1900 : 2000);
        }
    }

    // Create date using local time (month is 0-indexed)
    return new Date(year, month - 1, day);
}

function updateDateDisplay() {
    elements.dateDisplay.textContent = getISTDate().toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric'
    });
}

function getISTDate() {
    const d = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false
    });
    const parts = formatter.formatToParts(d);
    const year = Number(parts.find(p => p.type === 'year').value);
    const month = Number(parts.find(p => p.type === 'month').value) - 1;
    const day = Number(parts.find(p => p.type === 'day').value);
    const hour = Number(parts.find(p => p.type === 'hour').value);
    const minute = Number(parts.find(p => p.type === 'minute').value);
    
    const ist = new Date(year, month, day, hour, minute);
    // Roll over to the next day at 11:50 PM
    if (ist.getHours() === 23 && ist.getMinutes() >= 50) {
        ist.setDate(ist.getDate() + 1);
    }
    return ist;
}

function isToday(dateStr) {
    const date = parseDate(dateStr);
    if (!date || isNaN(date)) return false;

    const today = getISTDate();
    return date.getDate() === today.getDate() &&
        date.getMonth() === today.getMonth();
}

function calculateYears(dateStr) {
    const start = parseDate(dateStr);
    if (!start || isNaN(start)) return 0;

    const today = getISTDate();
    let years = today.getFullYear() - start.getFullYear();

    // Adjust if the anniversary hasn't happened yet this year
    const hasHappened = (today.getMonth() > start.getMonth()) ||
        (today.getMonth() === start.getMonth() && today.getDate() >= start.getDate());

    return hasHappened ? years : years - 1;
}

let lastEffectiveDateStr = "";

function initClock() {
    lastEffectiveDateStr = getISTDate().toDateString();
    const clockElement = document.getElementById('live-clock');
    if (!clockElement) return;

    function updateTime() {
        const now = new Date();
        clockElement.textContent = now.toLocaleTimeString('en-US', { 
            timeZone: 'Asia/Kolkata', 
            hour: '2-digit', 
            minute: '2-digit', 
            second: '2-digit' 
        }) + ' IST';

        // Auto-refresh the dashboard when the effective date changes (e.g. at 11:50 PM or midnight)
        const currentEffectiveDateStr = getISTDate().toDateString();
        if (currentEffectiveDateStr !== lastEffectiveDateStr) {
            lastEffectiveDateStr = currentEffectiveDateStr;
            updateDateDisplay();
            updateDashboard();
            showToast('Day Rollover', 'Showing wishes for the next day.');
        }
    }

    updateTime();
    setInterval(updateTime, 1000);
}

async function checkProxyHealth() {
    try {
        const response = await fetch('/ping');
        if (response.ok) {
            console.log('✅ Proxy server is reachable.');
        }
    } catch (err) {
        console.error('❌ Proxy server is NOT running:', err);
        showToast('Connection Error', 'Backend server is not reachable.');
    }
}

function getOrdinal(n) {
    if (n < 0) return "";
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return (s[(v - 20) % 10] || s[v] || s[0]);
}

// // Automated Messaging
elements.sendAllBtn.addEventListener('click', automateWishes);

async function automateWishes(e) {
    if (!confirm("Are you sure you want to trigger the daily automation now?")) return;

    elements.sendAllBtn.disabled = true;
    const btnText = elements.sendAllBtn.querySelector('.btn-text');
    const originalText = btnText ? btnText.textContent : "Automate All Wishes";
    if (btnText) btnText.textContent = "Processing Backend...";

    try {
        console.log(`🚀 Triggering backend automation...`);
        const response = await fetch('/trigger-wishes', { method: 'POST' });
        const data = await response.json();

        if (response.ok) {
            confetti();
            showToast('Automation Triggered', data.message || `Wishes processing in background.`);
        } else {
            showToast('Automation Failed', data.error || 'Check if proxy is running.');
        }
    } catch (err) {
        console.error('Error triggering backend automation:', err);
        showToast('System Error', 'Could not reach backend proxy server.');
    } finally {
        elements.sendAllBtn.disabled = false;
        if (btnText) btnText.textContent = originalText;
    }
}

async function processWish(emp, isBday, years) {
    const emailMsg = isBday
        ? `Happy Birthday, ${emp.name}! Wishing you a wonderful day filled with joy and success. Thank you for being a vital part of our institution!<br><br>- HR DEPARTMENT`
        : `Congratulations ${emp.name} on completing ${years} incredible year${years > 1 ? 's' : ''} with us! Your dedication and hard work continue to inspire the entire team. Happy ${years}${getOrdinal(years)} Work Anniversary!<br><br>- HR DEPARTMENT`;

    let waSuccess = false;
    let emailSuccess = false;

    // Send WhatsApp
    try {
        await sendWhatsApp(emp.mobile, isBday, emp.name, years);
        waSuccess = true;
    } catch (err) {
        console.error(`❌ Failed to send WhatsApp to ${emp.name}:`, err);
    }

    // Send Admin Reminders
    const adminNumbers = ['+918921998122', '+918592015955'];
    for (const adminNum of adminNumbers) {
        try {
            await new Promise(r => setTimeout(r, 500)); // Small pause to prevent rate-limiting
            await sendWhatsApp(adminNum, isBday, emp.name, years);
            console.log(`✅ Admin reminder WhatsApp sent to ${adminNum}`);
        } catch (err) {
            console.error(`❌ Failed to send admin reminder to ${adminNum}:`, err);
        }
    }

    // Send Email
    try {
        await sendEmail(emp.email, `Happy ${isBday ? 'Birthday' : 'Anniversary'}!`, emailMsg);
        // Send a copy to HR
        await sendEmail('hr@maryqueensmissionhospital.com', `${emp.name}'s ${isBday ? 'Birthday' : 'Anniversary'}`, emailMsg);
        emailSuccess = true;
    } catch (err) {
        console.error(`❌ Failed to send Email to ${emp.name}:`, err);
    }

    if (!waSuccess && !emailSuccess) {
        throw new Error(`Failed to send any wish to ${emp.name}`);
    }

    console.log(`✅ ${isBday ? 'Birthday' : 'Anniversary'} wish processed for ${emp.name}`);
    await new Promise(r => setTimeout(r, 1200)); 
}


async function sendEmail(to, subject, body) {
    if (!to) {
        console.log(`✉️ Skipping email: No email address provided.`);
        return;
    }

    console.log(`✉️ Dispatching Email to ${to}: [${subject}]`);

    try {
        const response = await fetch('/send-email', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ to, subject, html: body })
        });
        
        const data = await response.json();
        
        if (!response.ok) {
            console.error(`❌ Email failed:`, data.error);
            throw new Error(data.error || `HTTP ${response.status}`);
        }
        console.log(`✅ Email delivered successfully!`);
    } catch (err) {
        console.error(`❌ Error while sending email:`, err);
        throw err;
    }
}

async function sendIndividualEmail(email, name, isBday, years) {
    if (!email) {
        showToast('Error', 'No email address available for this employee.');
        return;
    }

    const emailMsg = isBday
        ? `Happy Birthday, ${name}! Wishing you a wonderful day filled with joy and success. Thank you for being a vital part of our institution!<br><br>- HR DEPARTMENT`
        : `Congratulations ${name} on completing ${years} incredible year${years > 1 ? 's' : ''} with us! Your dedication and hard work continue to inspire the entire team. Happy ${years}${getOrdinal(years)} Work Anniversary!<br><br>- HR DEPARTMENT`;

    showToast('Sending...', `Initiating email to ${name}...`);

    try {
        await sendEmail(email, `Happy ${isBday ? 'Birthday' : 'Anniversary'}!`, emailMsg);
        // Admin copy
        await sendEmail('hr@maryqueensmissionhospital.com', `${name}'s ${isBday ? 'Birthday' : 'Anniversary'}`, emailMsg);
        
        console.log('✅ Email Sent Successfully');
        showToast('Success!', `Email delivered to ${name}.`);
    } catch (err) {
        console.error('❌ Email Failed:', err);
        showToast('Send Failed', 'Failed to send email.');
    }
}

async function sendIndividualWhatsApp(mobile, name, isBday, years) {
    const message = isBday
        ? `Happy Birthday, ${name}! Wishing you a wonderful day filled with joy and success. Thank you for being a vital part of our institution!`
        : `Congratulations ${name} on completing ${years} incredible year${years > 1 ? 's' : ''} with us! Your dedication and hard work continue to inspire the entire team. Happy ${years}${getOrdinal(years)} Work Anniversary!`;

    showToast('Sending...', `Initiating wish to ${name}...`);

    try {
        const result = await sendWhatsApp(mobile, isBday, name, years);
        console.log('✅ Message Sent Successfully:', result);
        showToast('Success!', `Message delivered to ${name}.`);
    } catch (err) {
        console.error('❌ Send Failed:', err);

        // Extract the most useful error message
        let errorMsg = err.message;
        if (errorMsg.includes('API rejected request')) {
            errorMsg = "API Key rejected. Please check if your account is active in your GreenAds/Telinfy dashboard.";
        }

        showToast('Send Failed', `${errorMsg}. Opening manual window...`);

        // Wait a bit so they can read the toast, then fallback to manual
        setTimeout(() => {
            const cleanMobile = mobile ? String(mobile).replace(/\D/g, '') : '';
            // Auto-prefix 91 if it's a 10 digit Indian number
            const formattedMobile = cleanMobile.length === 10 ? '91' + cleanMobile : cleanMobile;
            const waLink = `https://wa.me/${formattedMobile}?text=${encodeURIComponent(message)}`;
            window.open(waLink, '_blank');
        }, 2000);
    }
}

async function sendWhatsApp(mobile, isBday, name, years) {
    if (!mobile) throw new Error('No mobile number provided');
    // 1. Format Phone Number (Crucial for WhatsApp APIs)
    let cleanMobile = String(mobile).replace(/\D/g, '');
    // If it's 10 digits, assume India (+91) as per the hospital's location
    if (cleanMobile.length === 10) {
        cleanMobile = '91' + cleanMobile;
        console.log(`ℹ️ Auto-prefixed country code: ${cleanMobile}`);
    }

    console.log(`📡 Attempting to send to ${cleanMobile} via Local Proxy...`);

    // We now use the Local Proxy (proxy.js) to bypass CORS issues entirely.
    const targetUrl = '/send-whatsapp';

    const templateName = isBday ? "wishes_1" : "work_anniversary_3";
    const parameters = isBday
        ? [{ type: "text", text: name }]
        : [{ type: "text", text: name }, { type: "text", text: years.toString() }];

    try {
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                to: cleanMobile,
                templateName: templateName.trim(),
                language: "en_US",
                templateBody: {
                    parameters: parameters
                }
            })
        });

        console.log("🚀 Payload sent to proxy:", { cleanMobile, templateName, parameters });

        // Some APIs return 200 even for failures, so we check the body
        const data = await response.json();

        if (!response.ok) {
            const errorText = data.error?.message || data.message || 'API rejected request';
            throw new Error(`API Error: ${errorText}`);
        }

        // Whapi specific success check (usually has a 'sent' or 'message' property)
        if (data.status === 'failed' || data.error) {
            throw new Error(data.error?.message || 'Message delivery failed');
        }

        // Fire off admin reminder in the background without blocking
        sendAdminReminder(name, isBday, years);

        return data;
    } catch (err) {
        // If it's a CORS error, it usually happens here in the fetch
        if (err.name === 'TypeError' && err.message.includes('fetch')) {
            throw new Error('Network/CORS Error: The browser blocked the direct API call. Please check if your API provider allows browser-side calls.');
        }
        throw err;
    }
}

// Admin Reminder Function
async function sendAdminReminder(name, isBday, years) {
    const targetUrl = '/send-whatsapp';
    const templateName = isBday ? "wishes_1" : "work_anniversary_3"; 
    
    // Do NOT modify the name with (Reminder) as WhatsApp API can strictly reject variables 
    // that don't match expected patterns or contain special characters.
    const parameters = isBday
        ? [{ type: "text", text: name }]
        : [{ type: "text", text: name }, { type: "text", text: years.toString() }];

    // Add a 1.5 second delay to avoid rate-limiting from the API provider
    setTimeout(async () => {
        const admins = ["918921998122", "918592015955"];
        for (const admin of admins) {
            try {
                await fetch(targetUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        to: admin,
                        templateName: templateName,
                        language: "en_US",
                        templateBody: {
                            parameters: parameters
                        }
                    })
                });
                console.log(`📌 Copy/Reminder sent to Admin (${admin}) for ${name}`);
            } catch (err) {
                console.error(`❌ Failed to send Admin Reminder to ${admin}:`, err);
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
    }, 1500);
}

// Modal Logic
const modal = {
    el: document.getElementById('preview-modal'),
    close: document.getElementById('close-modal'),
    toggle: document.getElementById('toggle-template-type'),
    viewBtn: document.getElementById('view-sample-btn'),

    avatar: document.getElementById('preview-avatar'),
    title: document.getElementById('visual-title'),
    msg: document.getElementById('visual-msg'),
    badge: document.getElementById('visual-badge'),
    currentType: 'birthday'
};

modal.viewBtn.addEventListener('click', () => {
    modal.el.classList.remove('modal-hidden');
    updateModalContent('birthday');
});

modal.close.addEventListener('click', () => {
    modal.el.classList.add('modal-hidden');
});

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        modal.el.classList.add('modal-hidden');
        if (elements.editModal) elements.editModal.classList.add('modal-hidden');
    }
});

document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', () => {
        modal.el.classList.add('modal-hidden');
        if (elements.editModal) elements.editModal.classList.add('modal-hidden');
    });
});

modal.toggle.addEventListener('click', () => {
    modal.currentType = modal.currentType === 'birthday' ? 'anniversary' : 'birthday';
    updateModalContent(modal.currentType);
    modal.toggle.textContent = modal.currentType === 'birthday' ? 'Switch to Anniversary' : 'Switch to Birthday';
});

function updateModalContent(type) {
    const isBday = type === 'birthday';
    modal.title.textContent = isBday ? 'Happy Birthday!' : 'Happy 5th Anniversary!';
    modal.msg.textContent = isBday
        ? "Wishing you a fantastic day filled with joy and success. We're so glad to have you on the team!"
        : "Congratulations on reaching this amazing milestone! Your hard work and dedication have been a huge part of our success.";

    modal.badge.classList.toggle('hidden', isBday);
    modal.badge.textContent = "5th Year";

    // Smooth transition
    gsap.from('#wish-visual', { scale: 0.95, opacity: 0.8, duration: 0.4, ease: 'back.out(1.7)' });
}

function showToast(title, msg) {
    document.getElementById('toast-title').textContent = title;
    document.getElementById('toast-msg').textContent = msg;
    elements.toast.className = 'toast-visible';
    setTimeout(() => elements.toast.className = 'toast-hidden', 4000);
}

function fireConfetti() {
    const duration = 3 * 1000;
    const end = Date.now() + duration;

    (function frame() {
        confetti({ particleCount: 3, angle: 60, spread: 55, origin: { x: 0 }, colors: ['#6366f1', '#ec4899'] });
        confetti({ particleCount: 3, angle: 120, spread: 55, origin: { x: 1 }, colors: ['#6366f1', '#ec4899'] });
        if (Date.now() < end) requestAnimationFrame(frame);
    }());
}


// --- Health Status, Retry Failed & Upcoming Celebrations (Next 7 Days) ---
async function refreshHealthBadge() {
    const badge = document.getElementById('health-status-badge');
    if (!badge) return;
    try {
        const res = await fetch('/health');
        const data = await res.json();
        const wa = data.whatsappConfigured ? 'WhatsApp: Ready' : 'WhatsApp: Not Configured';
        const em = data.emailConfigured ? 'Email: Ready' : 'Email: Not Configured';
        badge.textContent = `System Online | ${wa} | ${em}`;
    } catch {
        badge.textContent = 'System Offline';
    }
}

function renderUpcomingCelebrations() {
    const container = document.getElementById('upcoming-celebrations');
    if (!container || !Array.isArray(employees)) return;

    const today = new Date();
    const upcoming = [];
    for (let offset = 1; offset <= 7; offset++) {
        const target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
        const tDay = target.getDate();
        const tMonth = target.getMonth();
        const label = target.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

        for (const emp of employees) {
            const dob = typeof parseDateParts === 'function' ? parseDateParts(emp.dob) : null;
            const doj = typeof parseDateParts === 'function' ? parseDateParts(emp.doj) : null;
            if (dob && dob.day === tDay && dob.month === tMonth) {
                upcoming.push({ name: emp.name, type: 'Birthday', date: label });
            }
            if (doj && doj.day === tDay && doj.month === tMonth) {
                upcoming.push({ name: emp.name, type: 'Anniversary', date: label });
            }
        }
    }

    if (upcoming.length === 0) {
        container.innerHTML = '';
        return;
    }

    const itemsHtml = upcoming
        .map(u => `<li style="padding:0.25rem 0;"><strong>${u.date}</strong> — ${u.name} (${u.type})</li>`)
        .join('');
    container.innerHTML = `
        <div style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 1rem;">
            <h4 style="margin:0 0 0.5rem 0; font-size:0.95rem;">Upcoming (Next 7 Days)</h4>
            <ul style="list-style:none; padding:0; margin:0; font-size:0.85rem; color:var(--text-body);">${itemsHtml}</ul>
        </div>
    `;
}

document.addEventListener('DOMContentLoaded', () => {
    refreshHealthBadge();

    const retryBtn = document.getElementById('retry-failed-btn');
    if (retryBtn) {
        retryBtn.addEventListener('click', async () => {
            retryBtn.disabled = true;
            try {
                const res = await fetch('/trigger-wishes', { method: 'POST' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to trigger retry');
                if (typeof showToast === 'function') showToast('Retrying failed wishes...', 'success');
            } catch (err) {
                if (typeof showToast === 'function') showToast(err.message, 'error');
            } finally {
                retryBtn.disabled = false;
            }
        });
    }
});

socket.on('initial_data', renderUpcomingCelebrations);
socket.on('data_updated', renderUpcomingCelebrations);
