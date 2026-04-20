import { auth, db } from './firebase-config.js';
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

    'use strict';
    
    const columnKeys = [
        'coldLead', 'warmLead', 'hotLead', 'newLead', 'oldLead',
        'lead', 'notInterested', 'dnc', 'sold', 'listed', 'buyer', 
        'followup', 'correctNumber', 'wrongNumber', 'noAnswer', 
        'dncCorrect', 'dncWrong', 'deadNumber'
    ];

    const defaultLabels = {
        coldLead: 'COLD', warmLead: 'WARM', hotLead: 'HOT', newLead: 'NEW', oldLead: 'OLD',
        lead: 'LEAD', notInterested: 'NOT INT.', dnc: 'DNC', sold: 'SOLD', listed: 'LISTED',
        buyer: 'BUYER', followup: 'FOLLOWUP', correctNumber: 'CORR. #', wrongNumber: 'WRONG #',
        noAnswer: 'NO ANS.', dncCorrect: 'DNC CORR.', dncWrong: 'DNC WRG.', deadNumber: 'DEAD #'
    };
    
    let leads = [];
    let hiddenColumns = [];
    let columnLabels = { ...defaultLabels };
    let currentUser = null;
    let isAppInitialized = false;
    let hasUnsavedChanges = false;

    let currentSort = { column: null, direction: 1 };
    let editingId = null;
    let viewingDate = new Date(); // Tracks the currently viewed month
    let isQuarterlyView = false;

    // Check URL parameters to determine initial view
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('view') === 'quarterly') {
        isQuarterlyView = true;
    }
    
    const tableBody = document.querySelector('#leadsTable tbody');
    const tableFooter = document.querySelector('#leadsTable tfoot');
    const searchInput = document.getElementById('search');
    const monthDisplay = document.getElementById('currentMonthDisplay');
    const addRowBtn = document.getElementById('addRow');
    const quarterlyReportBtn = document.getElementById('quarterlyReportBtn');
    
    // Global Loader Toggle
    function toggleLoader(show) {
        const loader = document.getElementById('globalLoader');
        if (loader) loader.style.display = show ? 'flex' : 'none';
    }

    // Global Toast Function
    let toastTimeout;
    function showToast(message = 'Changes saved') {
        const toast = document.getElementById('toast');
        const toastMsg = document.getElementById('toastMessage');
        if (toast && toastMsg) {
            toastMsg.textContent = message;
            toast.classList.add('show');
            clearTimeout(toastTimeout);
            toastTimeout = setTimeout(() => toast.classList.remove('show'), 3000);
        }
    }

    // Hidden date picker for context menu functionality
    const hiddenPicker = document.createElement('input');
    hiddenPicker.type = 'date';
    hiddenPicker.id = 'hiddenDatePicker';
    document.body.appendChild(hiddenPicker);

    // Utility to scroll the table to the current day row
    function scrollToTodayRow() {
        const todayRow = document.querySelector('.today-row');
        if (todayRow) {
            todayRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return true;
        }
        return false;
    }

    // Utility to prevent functions from firing too rapidly
    function debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => { clearTimeout(timeout); func(...args); };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }

let audioCtx = null;
/**
 * Generates a subtle "tick" sound using the Web Audio API.
 */
function playNavigationSound() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(600, audioCtx.currentTime); // Subtle mid-range frequency
    gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime); // Keep volume low
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.05);

    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.05); // Very short duration for a "click" feel
}

    async function saveData(immediate = false) {
        if (!currentUser || !isAppInitialized) return;
        try {
            // Save tracker-specific data to its own collection to prevent overwriting profile data
            const result = await setDoc(doc(db, "leadsTracker", currentUser.uid), {
                leads: leads,
                columnLabels: columnLabels,
                hiddenColumns: hiddenColumns,
            });
            hasUnsavedChanges = false;
            showToast();
            return result;
        } catch (e) {
            console.error("Error saving to Firestore: ", e);
        }
    }
    
    function nextId() {
        return 'row-' + Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
    }
    
    // Calculates grand totals for the provided set of leads
    function calculateGrandTotals(data = leads) {
        const grandTotals = columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), {});
        let overallGrandTotal = 0;
        let workDays = 0;

        data.forEach(lead => {
            // Skip weekly summary rows to avoid double-counting in footer/summary bar
            if (lead.isWeeklyTotal) return;
            const rowTotal = columnKeys.reduce((sum, key) => sum + (Number(lead[key]) || 0), 0);
            overallGrandTotal += rowTotal;
            if (rowTotal > 0) workDays++;
            columnKeys.forEach(key => {
                grandTotals[key] += (Number(lead[key]) || 0);
            });
        });
        return { ...grandTotals, total: overallGrandTotal, workDays };
    }

    function updateMonthDisplay() {
        const options = isQuarterlyView ? { year: 'numeric' } : { month: 'long', year: 'numeric' };
        monthDisplay.textContent = viewingDate.toLocaleDateString('en-US', options);
    }

    function renderTable(filteredLeads = leads) {
        tableBody.innerHTML = '';
        
        filteredLeads.forEach(lead => {
            const row = document.createElement('tr');
            
            // Apply alternating week design
            if (lead.weekIndex !== undefined) {
                row.classList.add(lead.weekIndex % 2 === 0 ? 'week-even' : 'week-odd');
                row.setAttribute('data-week-index', lead.weekIndex);
            }

            // Highlight current week
            if (lead.isCurrentWeek) {
                row.classList.add('current-week');
            }
            
            if (lead.isWeeklyTotal) {
                row.classList.add('weekly-total-row');
                row.setAttribute('data-week-index', lead.weekIndex);
                const statusCells = columnKeys.map(key => {
                    const isHidden = hiddenColumns.includes(key);
                    return `<td class="number-col ${isHidden ? 'hidden' : ''}" data-key="${key}">${lead[key]}</td>`;
                }).join('');
                
                row.innerHTML = `
                    <td class="date-col" style="color: #1a73e8; font-weight: bold;">WEEK ${lead.weekNum} TOTAL<br><span style="font-size: 10px; font-weight: normal; opacity: 0.8;">Avg: ${lead.avgPerDay}/day</span></td>
                    <td class="number-col hidden"></td>
                    ${statusCells}
                    <td class="number-col total-col">${lead.total}</td>
                    <td></td>
                `;
                tableBody.appendChild(row);
                return;
            }

            row.setAttribute('data-id', lead.internalId);

            // Check if the lead's date is today (Local time comparison)
            const leadDate = new Date(lead.created);
            const today = new Date();
            const isToday = leadDate.getDate() === today.getDate() &&
                            leadDate.getMonth() === today.getMonth() &&
                            leadDate.getFullYear() === today.getFullYear();

            if (isToday) {
                row.classList.add('today-row');
            }

            const isLocked = lead.isLocked || false;
            const total = columnKeys.reduce((sum, key) => sum + (Number(lead[key]) || 0), 0);
            
            const statusCells = columnKeys.map(key => {
                const val = lead[key] || 0;
                const isHidden = hiddenColumns.includes(key);
                let highlightClass = val > 0 ? 'value-high' : '';
                
                let typeClass = '';
                if (key === 'coldLead') typeClass = 'col-cold';
                if (key === 'warmLead') typeClass = 'col-warm';
                if (key === 'hotLead') typeClass = 'col-hot';
                if (key === 'newLead') typeClass = 'col-new';
                if (key === 'oldLead') typeClass = 'col-old';

                return `<td contenteditable="${!isLocked}" data-key="${key}" class="number-col ${highlightClass} ${typeClass} ${isHidden ? 'hidden' : ''}">${val}</td>`;
            }).join('');
            
            const totalHighlightClass = total > 0 ? 'value-high' : '';

            const isoDate = lead.created ? lead.created.split('T')[0] : '';

            row.innerHTML = `
                <td class="date-col">
                    <input type="date" class="cell-date-input" value="${isoDate}" ${isLocked ? 'disabled' : ''} data-id="${lead.internalId}">
                </td>
                <td class="number-col hidden"></td>
                ${statusCells}
                <td class="number-col total-col ${totalHighlightClass}">${total}</td>
                <td>
                    <button class="action-btn ${isLocked ? 'edit' : 'save'}" onclick="window.app.toggleLock('${lead.internalId}')">
                        ${isLocked ? 'Edit' : 'Save'}
                    </button>
                    <button class="action-btn delete" onclick="window.app.deleteLead('${lead.internalId}')">Delete</button>
                </td>
            `;
            tableBody.appendChild(row);
        });
        
        if (filteredLeads.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="22" style="text-align: center; padding: 40px; color: #6c757d;">No data found. Add a row to start!</td>'
            tableBody.appendChild(row);
        }

        // Render Footer Totals
        updateFooterTotals(filteredLeads);
        updateSummaryBar(filteredLeads);
    }

    function renderQuarterlyReport() {
        const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        const currentYear = viewingDate.getFullYear();
        tableBody.innerHTML = '';

        // Group data by month
        const monthlyData = months.map((_, index) => {
            const leadsInMonth = leads.filter(l => {
                const d = new Date(l.created);
                return d.getFullYear() === currentYear && d.getMonth() === index;
            });
            return {
                name: months[index],
                totals: calculateGrandTotals(leadsInMonth)
            };
        });

        let qTotals = columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), { total: 0 });
        let qWorkDays = 0;

        monthlyData.forEach((data, index) => {
            const row = document.createElement('tr');
            row.setAttribute('data-month-index', index);
            const statusCells = columnKeys.map(key => {
                const val = data.totals[key] || 0;
                const isHidden = hiddenColumns.includes(key) || ['coldLead', 'warmLead', 'hotLead'].includes(key);
                
                const highlightClass = val > 0 ? 'value-high' : '';

                return `<td contenteditable="true" data-key="${key}" class="number-col ${highlightClass} ${isHidden ? 'hidden' : ''}">${val}</td>`;
            }).join('');

            const workDaysInMonth = leads.filter(l => {
                const d = new Date(l.created);
                const rowTotal = columnKeys.reduce((sum, k) => sum + (Number(l[k]) || 0), 0);
                return d.getFullYear() === currentYear && d.getMonth() === index && rowTotal > 0;
            }).length;
            qWorkDays += workDaysInMonth;

            const totalHighlightClass = data.totals.total > 0 ? 'value-high' : '';

            row.innerHTML = `
                <td style="font-weight: 500; background: #f8f9fa;">${data.name}</td>
                <td class="number-col">${workDaysInMonth}</td>
                ${statusCells}
                <td class="number-col total-col ${totalHighlightClass}">${data.totals.total}</td>
                <td></td>
            `;
            tableBody.appendChild(row);

            // Accumulate Quarter totals
            columnKeys.forEach(key => qTotals[key] += data.totals[key]);
            qTotals.total += data.totals.total;

            // Render Quarter Summary Row every 3 months
            if ((index + 1) % 3 === 0) {
                const qNum = (index + 1) / 3;
                const qRow = document.createElement('tr');
                qRow.classList.add('quarter-total-row');
                const qCells = columnKeys.map(key => {
                    const isHidden = hiddenColumns.includes(key) || ['coldLead', 'warmLead', 'hotLead'].includes(key);
                    return `<td class="number-col ${isHidden ? 'hidden' : ''}" data-key="${key}">${qTotals[key]}</td>`;
                }).join('');

                qRow.innerHTML = `
                    <td style="color: #1a73e8;">Q${qNum} TOTAL</td>
                    <td class="number-col" style="color: #1a73e8;">${qWorkDays}</td>
                    ${qCells}
                    <td class="number-col total-col" style="color: #1a73e8;">${qTotals.total}</td>
                    <td></td>
                `;
                tableBody.appendChild(qRow);
                qTotals = columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), { total: 0 });
                qWorkDays = 0;
            }
        });
    }

    function updateSummaryBar(data) {
        const totals = calculateGrandTotals(data);
        // Ensure summary cards use current labels
        const bar = document.getElementById('summaryBar');
        const types = [
            { key: 'coldLead', label: columnLabels.coldLead, class: 'col-cold' },
            { key: 'warmLead', label: columnLabels.warmLead, class: 'col-warm' },
            { key: 'hotLead', label: columnLabels.hotLead, class: 'col-hot' },
            { key: 'newLead', label: columnLabels.newLead, class: 'col-new' },
            { key: 'oldLead', label: columnLabels.oldLead, class: 'col-old' }
        ];

        bar.innerHTML = types.map(t => `
            <div class="summary-card ${t.class}">
                <span>${t.label}</span>
                <span>${totals[t.key]}</span>
            </div>
        `).join('');
    }

    function updateHeaderLabels() {
        document.querySelectorAll('th[data-sort]').forEach(th => {
            const key = th.dataset.sort;
            if (columnLabels[key]) {
                const labelSpan = th.querySelector('span') || th;
                if (labelSpan === th) th.setAttribute('contenteditable', 'true');
                labelSpan.textContent = columnLabels[key];
            }
        });
    }

    /**
     * Synchronizes the UI elements and table headers based on the current view (Monthly vs Quarterly)
     * and the hiddenColumns preference.
     */
    function syncViewUI() {
        if (!isAppInitialized && !currentUser) return;
        const workDaysHeader = document.getElementById('workDaysHeader');
        const dateHeaderLabel = document.getElementById('dateHeaderLabel');
        const addRowBtn = document.getElementById('addRow');
        
        updateMonthDisplay();

        if (isQuarterlyView) {
            workDaysHeader?.classList.remove('hidden');
            if (dateHeaderLabel) dateHeaderLabel.textContent = 'MONTH';
            addRowBtn?.classList.add('hidden');
            if (quarterlyReportBtn) quarterlyReportBtn.textContent = '📅 Monthly Tracker';
        } else {
            workDaysHeader?.classList.add('hidden');
            if (dateHeaderLabel) dateHeaderLabel.textContent = 'DATE';
            addRowBtn?.classList.remove('hidden');
            if (quarterlyReportBtn) quarterlyReportBtn.textContent = '📊 Quarterly Report';
        }

        // Sync visibility of status headers with hiddenColumns and view logic
        document.querySelectorAll('th[data-sort]').forEach(th => {
            const key = th.dataset.sort;
            if (columnKeys.includes(key)) {
                const isHidden = hiddenColumns.includes(key) || (isQuarterlyView && ['coldLead', 'warmLead', 'hotLead'].includes(key));
                th.classList.toggle('hidden', !!isHidden);
            }
        });
    }

    // Updates the footer values without re-rendering the whole table
    function updateFooterTotals(data = leads) {
        const totals = calculateGrandTotals(data);
        const footerTotalHighlight = totals.total > 0 ? 'value-high' : '';

        const workDaysCell = isQuarterlyView ? `<th class="number-col">${totals.workDays}</th>` : '';

        tableFooter.innerHTML = `
            <tr class="grand-total-row">
                <th>${isQuarterlyView ? 'YEAR TOTAL' : 'Weekly Totals'}</th>
                ${workDaysCell}
                ${columnKeys.map(key => {
                    const isHidden = hiddenColumns.includes(key) || (isQuarterlyView && ['coldLead', 'warmLead', 'hotLead'].includes(key));
                    return `<th class="number-col ${isHidden ? 'hidden' : ''}">${totals[key]}</th>`;
                }).join('')}
                <th class="number-col total-col ${footerTotalHighlight}">${totals.total}</th>
                <th></th>
            </tr>
        `;
    }
    
    // Add new lead
    function addNewLead() {
        // Default new row to the month being viewed
        const newDate = new Date(viewingDate);
        if (newDate.getMonth() === new Date().getMonth() && newDate.getFullYear() === new Date().getFullYear()) {
            // If viewing current month, use today's exact time
        } else {
            newDate.setDate(1); // Default to 1st of that month
        }

        const newLead = {
            internalId: nextId(),
            ...columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), {}),
            created: newDate.toISOString()
        };
        leads.unshift(newLead);
        hasUnsavedChanges = true;
        saveData();
        filterAndRender();
    }
    
    async function toggleLock(id) {
        let lead = leads.find(l => l.internalId === id);

        // Handle cases where the button has a stale placeholder ID (date-YYYY-MM-DD)
        // but the lead has already been promoted to a permanent ID
        if (!lead && id.startsWith('date-')) {
            const dateStr = id.replace('date-', '');
            lead = leads.find(l => l.created.startsWith(dateStr));
            
            // If still not found, the user is locking a row they haven't typed in yet
            if (!lead) {
                lead = {
                    internalId: nextId(),
                    created: `${dateStr}T12:00:00Z`,
                    ...columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), {})
                };
                leads.push(lead);
            }
        }

        if (lead) {
            lead.isLocked = !lead.isLocked;
            hasUnsavedChanges = true;
            await saveData(true); // Force immediate cloud sync
            filterAndRender();
        }
    }

    function deleteLead(id) {
        if (confirm('Are you sure you want to delete this lead?')) {
            leads = leads.filter(l => l.internalId !== id);
            hasUnsavedChanges = true;
            saveData();
            filterAndRender();
        }
    }
    
    function filterAndRender() {
        const term = searchInput.value.toLowerCase();
        const viewYear = viewingDate.getFullYear();

        // Always sync UI headers before rendering to prevent disappearing columns
        syncViewUI();

        if (isQuarterlyView) {
            renderQuarterlyReport();
            updateFooterTotals(leads.filter(l => new Date(l.created).getFullYear() === viewYear));
            updateSummaryBar(leads.filter(l => new Date(l.created).getFullYear() === viewYear));
            return;
        }

        const viewMonth = viewingDate.getMonth();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
        
        const today = new Date();
        const isCurrentMonthView = today.getFullYear() === viewYear && today.getMonth() === viewMonth;
        const todayDate = today.getDate();
        let currentWeekIndex = -1;
        const getYMD = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        
        // Determine which week index contains "today"
        let tempWeekIndex = 0;
        let tempDaysInWeek = 0;
        for (let d = 1; d <= daysInMonth; d++) {
            if (isCurrentMonthView && d === todayDate) currentWeekIndex = tempWeekIndex;
            const dateObj = new Date(viewYear, viewMonth, d);
            const dayOfWeek = dateObj.getDay();
            if (dayOfWeek !== 0 && dayOfWeek !== 6) tempDaysInWeek++;
            if (dayOfWeek === 5 || d === daysInMonth) {
                if (tempDaysInWeek > 0) {
                    tempWeekIndex++;
                    tempDaysInWeek = 0;
                }
            }
        }

        let displayList = [];
        let weekTotals = columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), { total: 0 });
        let daysInCurrentWeek = 0;
        let weekIndex = 0;

        for (let d = 1; d <= daysInMonth; d++) {
            const dateObj = new Date(viewYear, viewMonth, d);
            const dayOfWeek = dateObj.getDay();
            const dateStr = getYMD(dateObj);
            
            if (dayOfWeek !== 0 && dayOfWeek !== 6) {
                let lead = leads.find(l => l.created.startsWith(dateStr));
                
                if (!lead) {
                    lead = {
                        internalId: `date-${dateStr}`,
                        created: `${dateStr}T12:00:00Z`, // Use noon UTC for stability
                        isPlaceholder: true,
                        ...columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), {})
                    };
                }

                const matchesTerm = !term || columnKeys.some(key => 
                    lead[key]?.toString().toLowerCase().includes(term)
                ) || lead.created.toLowerCase().includes(term);
                
                if (matchesTerm) {
                    lead.weekIndex = weekIndex;
                    lead.isCurrentWeek = (weekIndex === currentWeekIndex);
                    daysInCurrentWeek++;
                    displayList.push(lead);
                    // Accumulate weekly totals
                    columnKeys.forEach(key => weekTotals[key] += (Number(lead[key]) || 0));
                    weekTotals.total += columnKeys.reduce((sum, k) => sum + (Number(lead[k]) || 0), 0);
                }
            }

            // Insert Weekly Total row on Fridays (5) or last day of month
            if (dayOfWeek === 5 || d === daysInMonth) {
                if (daysInCurrentWeek > 0) {
                    displayList.push({ 
                        isWeeklyTotal: true, 
                        weekIndex: weekIndex,
                        isCurrentWeek: (weekIndex === currentWeekIndex),
                        weekNum: weekIndex + 1,
                        avgPerDay: (weekTotals.total / daysInCurrentWeek).toFixed(1),
                        ...weekTotals 
                    });
                    weekTotals = columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), { total: 0 });
                    daysInCurrentWeek = 0;
                    weekIndex++;
                }
            }
        }

        // Apply sort
        if (currentSort.column && !term) { // Sorting is disabled in full month grid to keep dates chronological
            displayList.sort((a, b) => {
                if (a.isWeeklyTotal || b.isWeeklyTotal) return 0;
                let aVal = a[currentSort.column] || '';
                let bVal = b[currentSort.column] || '';
                if (typeof aVal === 'string') aVal = aVal.toLowerCase();
                if (typeof bVal === 'string') bVal = bVal.toLowerCase();
                
                if (aVal < bVal) return -currentSort.direction;
                if (aVal > bVal) return currentSort.direction;
                return 0;
            });
        }
        
        renderTable(displayList);
    }
    
    // Sort handler
    function setupSorting() {
        document.querySelectorAll('th[data-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const column = th.dataset.sort;
                if (currentSort.column === column) {
                    currentSort.direction *= -1;
                } else {
                    currentSort = { column, direction: 1 };
                }
                filterAndRender();
            });
        });
    }
    
    // Export to CSV
    function exportCSV() {
        const headers = ['DATE', 'COLD', 'WARM', 'HOT', 'NEW', 'OLD', 'LEAD', 'NOT INT.', 'DNC', 'SOLD', 'LISTED', 'BUYER', 'FOLLOWUP', 'CORR. #', 'WRONG #', 'NO ANS.', 'DNC CORR.', 'DNC WRG.', 'DEAD #', 'TOTAL'];
        
        const grandTotals = calculateGrandTotals(leads);
        const grandTotalRowData = ['GRAND TOTAL', ...columnKeys.map(key => grandTotals[key])];
        grandTotalRowData.push(grandTotals.total); // Add the overall grand total

        const csvContent = [
            headers.join(','),
            ...leads.map(lead => {
                const rowData = columnKeys.map(key => lead[key] || 0);
                const total = rowData.reduce((a, b) => a + b, 0);
                const date = lead.created ? lead.created.split('T')[0] : '';
                return [date, ...rowData, total].join(',');
            }),
            grandTotalRowData.join(',') // Add the grand total row to CSV
        ].join('\n');
        
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `leads-${new Date().toISOString().slice(0,10)}.csv`;
        link.click();
    }
    
    // Event listeners
    function setupEventListeners() {
        // Debounce search so it doesn't lag while typing
        const debouncedFilter = debounce(filterAndRender, 250);
        const debouncedSave = debounce(saveData, 500);

        searchInput.addEventListener('input', debouncedFilter);
        addRowBtn.addEventListener('click', addNewLead);
        document.getElementById('exportCsv').addEventListener('click', exportCSV);

        document.getElementById('scrollToToday')?.addEventListener('click', (e) => {
            e.stopPropagation(); // Prevent triggering the column sort
            if (scrollToTodayRow()) {
                showToast("Scrolled to today");
            } else {
                showToast("Today's row not found in current view");
            }
        });

        // Global Navigation Interceptor: Ensure data is saved before moving away
        document.querySelectorAll('a[href]').forEach(link => {
            link.addEventListener('click', async (e) => {
                if (link.hostname === window.location.hostname && !link.hash && !link.target && hasUnsavedChanges) {
                    e.preventDefault();
                    toggleLoader(true);
                    try {
                        await saveData(true); // Force and wait for cloud sync
                    } finally {
                        window.location.href = link.href;
                    }
                }
            });
        });

        window.addEventListener('beforeunload', (e) => {
            if (hasUnsavedChanges) {
                e.preventDefault();
                e.returnValue = '';
            }
        });

        quarterlyReportBtn.addEventListener('click', () => {
            isQuarterlyView = !isQuarterlyView;
            syncViewUI();
            filterAndRender();
        });

        // Handle date input changes
        tableBody.addEventListener('change', (e) => {
            if (!e.target.classList.contains('cell-date-input')) return;
            const id = e.target.dataset.id;
            const lead = leads.find(l => l.internalId === id);
            if (!lead) return;
            
            const newDate = new Date(e.target.value);
            if (!isNaN(newDate.getTime())) {
                lead.created = newDate.toISOString();
                hasUnsavedChanges = true;
                debouncedSave();
                filterAndRender();
            }
        });

        // Handle header label edits
        document.querySelector('#leadsTable thead').addEventListener('input', (e) => {
            const th = e.target.closest('th[data-sort]');
            if (!th) return;
            
            const key = th.dataset.sort;
            const newLabel = th.textContent.trim().replace('📍', ''); // Keep icon out of label
            if (key && newLabel) {
                columnLabels[key] = newLabel;
                updateSummaryBar(leads); // Update cards immediately
                debouncedSave();
            }
        });

        // Live typing handler
        tableBody.addEventListener('input', (e) => {
            const cell = e.target;
            const row = cell.closest('tr');
            const id = row.getAttribute('data-id');
            const monthIdx = row.getAttribute('data-month-index');
            let lead = id ? leads.find(l => l.internalId === id) : null;
            
            // Convert placeholder to real lead on first edit
            if (!lead && id && id.startsWith('date-')) {
                const dateISO = id.replace('date-', '');
                lead = {
                    internalId: nextId(),
                    created: new Date(dateISO).toISOString(),
                    ...columnKeys.reduce((acc, key) => ({ ...acc, [key]: 0 }), {})
                };
                leads.push(lead);
                row.setAttribute('data-id', lead.internalId);
            }

            const key = cell.dataset.key;
            if (key) {
                const val = parseInt(cell.textContent.trim()) || 0;
                
                if (lead) {
                    lead[key] = val;
                } else if (monthIdx !== null) {
                    // Editing Quarterly summary: Sync change to the first record of that month
                    const m = parseInt(monthIdx);
                    const y = viewingDate.getFullYear();
                    syncQuarterlyEditToRecords(y, m, key, val);
                }
                
                // Update classes for this cell
                cell.classList.remove('value-zero', 'value-high');
                if (val > 0) cell.classList.add('value-high');
                
                // Update row total visually by summing all editable status cells in the row
                let rowTotal = 0;
                row.querySelectorAll('td[data-key]').forEach(c => {
                    rowTotal += parseInt(c.textContent.trim()) || 0;
                });

                const totalCell = row.querySelector('.total-col');
                if (totalCell) {
                    totalCell.textContent = rowTotal;
                    totalCell.classList.remove('value-zero', 'value-high');
                    if (rowTotal > 0) totalCell.classList.add('value-high');
                }

                if (!isQuarterlyView && row.dataset.weekIndex !== undefined) {
                    updateWeeklyVisualSummaries(row.dataset.weekIndex);
                }
                
                // Recalculate all totals (Quarterly or Monthly)
                if (isQuarterlyView) {
                    updateQuarterlyVisualSummaries();
                    const yearLeads = leads.filter(l => new Date(l.created).getFullYear() === viewingDate.getFullYear());
                    updateFooterTotals(yearLeads);
                    updateSummaryBar(yearLeads);
                } else if (lead) {
                    const monthLeads = leads.filter(l => {
                        const d = new Date(l.created);
                        return d.getFullYear() === viewingDate.getFullYear() && d.getMonth() === viewingDate.getMonth();
                    });
                    updateFooterTotals(monthLeads); 
                    updateSummaryBar(monthLeads);
                }
            }
            // Save to storage in the background after typing stops
            hasUnsavedChanges = true;
            debouncedSave();
        });

        // Helper to find/create a record to store Quarterly summary edits
        function syncQuarterlyEditToRecords(year, month, key, value) {
            const monthLeads = leads.filter(l => {
                const d = new Date(l.created);
                return d.getFullYear() === year && d.getMonth() === month;
            });

            if (monthLeads.length === 0) {
                const targetLead = {
                    internalId: nextId(),
                    created: new Date(year, month, 1).toISOString(),
                    ...columnKeys.reduce((acc, k) => ({ ...acc, [k]: 0 }), {})
                };
                targetLead[key] = value;
                leads.push(targetLead);
            } else {
                // Consolidation: To ensure the monthly sum exactly matches the aggregate value entered,
                // we update the first lead of the month and zero out the specific key in all others.
                monthLeads[0][key] = value;
                for (let i = 1; i < monthLeads.length; i++) {
                    monthLeads[i][key] = 0;
                }
            }
        }

        // Live update for Q1-Q4 rows in the table
        function updateQuarterlyVisualSummaries() {
            const rows = Array.from(tableBody.querySelectorAll('tr'));
            let qAccumulators = columnKeys.reduce((acc, k) => ({...acc, [k]: 0}), { total: 0, workDays: 0 });

            rows.forEach(row => {
                if (row.classList.contains('quarter-total-row')) {
                    // Update all individual status columns for the Quarter Total
                    row.querySelectorAll('td[data-key]').forEach(td => {
                        const key = td.dataset.key;
                        const val = qAccumulators[key] || 0;
                        td.textContent = val;
                        td.classList.remove('value-zero');
                        td.classList.toggle('value-high', val > 0);
                    });
                    const qWorkDaysCell = row.cells[1];
                    if (qWorkDaysCell) qWorkDaysCell.textContent = qAccumulators.workDays;
                    
                    const qTotalCell = row.querySelector('.total-col');
                    if (qTotalCell) {
                        qTotalCell.textContent = qAccumulators.total;
                        qTotalCell.classList.remove('value-zero');
                        qTotalCell.classList.toggle('value-high', qAccumulators.total > 0);
                    }
                    // Reset for next quarter
                    qAccumulators = columnKeys.reduce((acc, k) => ({...acc, [k]: 0}), { total: 0, workDays: 0 });
                } else if (row.hasAttribute('data-month-index')) {
                    columnKeys.forEach(k => {
                        const cell = row.querySelector(`td[data-key="${k}"]`);
                        qAccumulators[k] += parseInt(cell?.textContent || '0') || 0;
                    });
                    qAccumulators.workDays += parseInt(row.cells[1]?.textContent.trim() || '0') || 0;
                    qAccumulators.total += parseInt(row.querySelector('.total-col')?.textContent || '0') || 0;
                }
            });
        }

        function updateWeeklyVisualSummaries(weekIdx) {
            if (weekIdx === undefined) return;
            const weekRows = Array.from(tableBody.querySelectorAll(`tr[data-week-index="${weekIdx}"]`));
            const leadRows = weekRows.filter(r => r.hasAttribute('data-id'));
            const weeklyTotalRow = weekRows.find(r => r.classList.contains('weekly-total-row'));
            
            if (!weeklyTotalRow) return;
            const totals = columnKeys.reduce((acc, k) => ({...acc, [k]: 0}), { total: 0 });
            let daysInWeek = 0;

            leadRows.forEach(r => {
                daysInWeek++;
                columnKeys.forEach(k => {
                    totals[k] += parseInt(r.querySelector(`td[data-key="${k}"]`)?.textContent || '0') || 0;
                });
                totals.total += parseInt(r.querySelector('.total-col')?.textContent || '0') || 0;
            });

            columnKeys.forEach(k => {
                const cell = weeklyTotalRow.querySelector(`td[data-key="${k}"]`);
                if (cell) cell.textContent = totals[k];
            });
            const weeklyTotalCell = weeklyTotalRow.querySelector('.total-col');
            if (weeklyTotalCell) weeklyTotalCell.textContent = totals.total;

            const dateCell = weeklyTotalRow.querySelector('.date-col');
            if (dateCell) {
                const avg = daysInWeek > 0 ? (totals.total / daysInWeek).toFixed(1) : '0.0';
                dateCell.innerHTML = `WEEK ${parseInt(weekIdx) + 1} TOTAL<br><span style="font-size: 10px; font-weight: normal; opacity: 0.8;">Avg: ${avg}/day</span>`;
            }
        }

        document.getElementById('prevMonth').addEventListener('click', () => {
            if (isQuarterlyView) {
                viewingDate.setFullYear(viewingDate.getFullYear() - 1);
            } else {
                viewingDate.setMonth(viewingDate.getMonth() - 1);
            }
            updateMonthDisplay();
            
            // Trigger subtle transition animation
            tableBody.classList.remove('table-animate');
            void tableBody.offsetWidth; // Force reflow to restart animation
            tableBody.classList.add('table-animate');
            
            filterAndRender();
        });
        document.getElementById('nextMonth').addEventListener('click', () => {
            if (isQuarterlyView) {
                viewingDate.setFullYear(viewingDate.getFullYear() + 1);
            } else {
                viewingDate.setMonth(viewingDate.getMonth() + 1);
            }
            updateMonthDisplay();
            
            // Trigger subtle transition animation
            tableBody.classList.remove('table-animate');
            void tableBody.offsetWidth; // Force reflow to restart animation
            tableBody.classList.add('table-animate');
            
            filterAndRender();
        });

        // Keyboard navigation for table cells
        tableBody.addEventListener('keydown', (e) => {
            const key = e.key;
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) return;

            const cell = e.target;
            if (cell.tagName !== 'TD' || cell.contentEditable !== 'true') return;

            const row = cell.closest('tr');
            const colIndex = cell.cellIndex;
            let targetCell;

            if (key === 'ArrowUp') {
                const prevRow = row.previousElementSibling;
                if (prevRow) targetCell = prevRow.cells[colIndex];
            } else if (key === 'ArrowDown') {
                const nextRow = row.nextElementSibling;
                if (nextRow) targetCell = nextRow.cells[colIndex];
            } else if (key === 'ArrowLeft') {
                targetCell = cell.previousElementSibling;
                while (targetCell && (targetCell.contentEditable !== 'true' || targetCell.classList.contains('hidden'))) {
                    targetCell = targetCell.previousElementSibling;
                }
            } else if (key === 'ArrowRight') {
                targetCell = cell.nextElementSibling;
                while (targetCell && (targetCell.contentEditable !== 'true' || targetCell.classList.contains('hidden'))) {
                    targetCell = targetCell.nextElementSibling;
                }
            }

            if (targetCell && targetCell.contentEditable === 'true') {
                e.preventDefault();
                targetCell.focus();
                playNavigationSound();
                // Automatically select text for faster editing
                const range = document.createRange();
                range.selectNodeContents(targetCell);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
            }
        });
    }
    
    // Init app
    window.app = {
        deleteLead,
        toggleLock,
        logout: async () => {
            try {
                await saveData(true); // Final sync
                await signOut(auth);
                window.location.href = 'LogInPage.html';
            } catch (err) { console.error("Logout error:", err); }
        }
    };
    
    // Initialize
    function init() {
        onAuthStateChanged(auth, async (user) => {
            if (user) {
                currentUser = user;
                toggleLoader(true); // Show loader while fetching initial data
                
                const loaderTimeout = setTimeout(() => {
                    const loader = document.getElementById('globalLoader');
                    if (loader && loader.style.display === 'flex') {
                        toggleLoader(false);
                        showToast("Connection timeout. Data might be stale.");
                    }
                }, 10000);

                try {
                    // Fetch tracker data from the dedicated leadsTracker collection
                    const trackerRef = doc(db, "leadsTracker", user.uid);
                    const trackerSnap = await getDoc(trackerRef);
                    
                    if (trackerSnap.exists()) {
                        const data = trackerSnap.data();
                        leads = data.leads || [];
                        columnLabels = { ...defaultLabels, ...(data.columnLabels || {}) };
                        hiddenColumns = data.hiddenColumns || [];
                    } else {
                        // Fallback: Check if data still exists in the old 'users' collection (Migration support)
                        const legacyRef = doc(db, "users", user.uid);
                        const legacySnap = await getDoc(legacyRef);
                        if (legacySnap.exists()) {
                            const legacyData = legacySnap.data();
                            leads = legacyData.leads || [];
                            columnLabels = { ...defaultLabels, ...(legacyData.columnLabels || {}) };
                            hiddenColumns = legacyData.hiddenColumns || [];
                            // Data will be moved to leadsTracker on the next save
                        }
                    }
                } catch (err) {
                    console.error("Initialization error:", err);
                } finally {
                    clearTimeout(loaderTimeout);
                    toggleLoader(false); // ALWAYS hide loader when ready
                }
                
                // Personalize the header
                const header = document.querySelector('h1');
                if (header) {
                    const photoURL = user.photoURL || `https://ui-avatars.com/api/?name=${user.displayName || 'User'}&background=random`;
                    
                    const hour = new Date().getHours();
                    let greeting = "Good Evening";
                    if (hour < 12) greeting = "Good Morning";
                    else if (hour < 18) greeting = "Good Afternoon";

                    header.innerHTML = `
                        <div class="header-profile-container">
                            <img src="${photoURL}" class="header-profile-pic" id="profileDropdownTrigger" alt="Profile">
                            <div class="profile-dropdown" id="profileDropdown">
                                <a href="Profile.html">
                                    <svg viewBox="0 0 24 24"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>
                                    Settings
                                </a>
                                <a href="#" id="headerLogout">
                                    <svg viewBox="0 0 24 24"><path d="M10.09 15.59L11.5 17l5-5-5-5-1.41 1.41L12.67 11H3v2h9.67l-2.58 2.59zM19 3H5c-1.11 0-2 .9-2 2v4h2V5h14v14H5v-4H3v4c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z"/></svg>
                                    Log Out
                                </a>
                            </div>
                        </div>
                        <span style="color:#5f6368; font-size:14px; margin-left:10px; font-weight:400;">${greeting}, ${user.displayName || 'User'}!</span>
                        <span style="margin-left: 15px;">SheetOrbit <span class="header-view-type">MonthlyView</span></span>`;
                    
                    const trigger = document.getElementById('profileDropdownTrigger');
                    const dropdown = document.getElementById('profileDropdown');
                    trigger.addEventListener('click', (e) => { e.stopPropagation(); dropdown.classList.toggle('show'); });
                    document.addEventListener('click', () => dropdown.classList.remove('show'));
                    document.getElementById('headerLogout').addEventListener('click', (e) => { e.preventDefault(); window.app.logout(); });
                }

            updateMonthDisplay();
                const isFirstLoad = !isAppInitialized;
                if (isFirstLoad) {
                    setupSorting();
                    setupEventListeners();
                    syncViewUI();
                    isAppInitialized = true;
                }
                
                updateHeaderLabels();
                filterAndRender();
                if (isFirstLoad) {
                    setTimeout(scrollToTodayRow, 500);
                }
            } else {
                window.location.href = 'LogInPage.html';
            }
        });
    }
    
    init();
