/**
 * PDF Export Module for Internal Audit Tracking System
 * Generates formatted multi-page PDF summary report with separated Regular Annual Audit Units
 * and Other Audits / Special Projects ("งานตรวจสอบอื่น") sections.
 * Supports Single-Year and Multi-Year modes, date-vs-today effective status checks,
 * custom editable subtitles, and per-project remarks.
 */

function escapeHtmlForPdf(str) {
  if (str === undefined || str === null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generatePdfReport(options) {
  let masterLists = [], rawAuditList = [], delayList = [], filteredUnits = [], unstartedUnitsList = [];
  let selectedFiscalYear = "ALL", selectedTeam = "ALL";
  let totalPlannedUnitsCount = 0, completedUnitsCount = 0, overallCompletionRate = 0;
  let fiscalYearOptions = ["2570", "2569"];
  let includeStatusDetails = true;
  let mergeReportedStatus = false;
  let executiveSummarySubtitle = "";
  let projectSummarySubtitle = "";
  let projectRemarks = {};

  if (options && typeof options === 'object' && !Array.isArray(options)) {
    masterLists = options.masterLists || [];
    rawAuditList = options.rawAuditList || [];
    delayList = options.delayList || [];
    filteredUnits = options.filteredUnits || [];
    unstartedUnitsList = options.unstartedUnitsList || [];
    selectedFiscalYear = options.selectedFiscalYear || "ALL";
    selectedTeam = options.selectedTeam || "ALL";
    totalPlannedUnitsCount = options.totalPlannedUnitsCount || 0;
    completedUnitsCount = options.completedUnitsCount || 0;
    overallCompletionRate = options.overallCompletionRate || 0;
    includeStatusDetails = options.includeStatusDetails !== undefined ? options.includeStatusDetails : true;
    mergeReportedStatus = !!options.mergeReportedStatus;
    if (options.executiveSummarySubtitle !== undefined && options.executiveSummarySubtitle !== null) {
      executiveSummarySubtitle = String(options.executiveSummarySubtitle).trim();
    }
    if (options.projectSummarySubtitle !== undefined && options.projectSummarySubtitle !== null) {
      projectSummarySubtitle = String(options.projectSummarySubtitle).trim();
    }
    if (options.projectRemarks && typeof options.projectRemarks === 'object') {
      projectRemarks = options.projectRemarks;
    }
    if (options.parsedSchema && options.parsedSchema.years && options.parsedSchema.years.length > 0) {
      fiscalYearOptions = options.parsedSchema.years;
    }
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const parsedSchema = options.parsedSchema || {};

  // Determine list of active years for report
  const sortedYearOptions = [...fiscalYearOptions].sort((a, b) => a.localeCompare(b));
  let activeYears = [];

  const selectedYears = options.selectedFiscalYears || (options.selectedFiscalYear ? [options.selectedFiscalYear] : ["ALL"]);

  if (Array.isArray(selectedYears) && !selectedYears.includes("ALL") && selectedYears.length > 0) {
    activeYears = [...selectedYears].sort((a, b) => a.localeCompare(b));
  } else if (typeof selectedYears === "string" && selectedYears !== "ALL") {
    activeYears = [selectedYears];
  } else {
    activeYears = sortedYearOptions.length > 0 ? sortedYearOptions : ["2569", "2570"];
  }

  const isMultiYear = activeYears.length > 1;
  const orientation = (options && options.orientation) ? options.orientation : "landscape";

  // Build approved extension end-date map from Delay sheet (so Col H respects approved delays)
  const deptExtensionEndDateMap = {};
  if (Array.isArray(delayList)) {
    delayList.forEach(item => {
      const itemDept = String(item.Department || item.department || item["ส่วนงาน"] || item._col3 || "").trim();
      if (!itemDept) return;
      const deanStatus = String(item.DeanStatus || item.status || item.Status || item._col11 || "").trim();
      const leaderStatus = String(item.LeaderStatus || item._col9 || item._col8 || "").trim();
      const isApproved = deanStatus.includes("อนุมัติ") || deanStatus.includes("อนุมัติแล้ว") ||
        ((deanStatus === "-" || !deanStatus) && (leaderStatus.includes("อนุมัติ") || leaderStatus.includes("ผ่านพิจารณา")));
      if (isApproved) {
        const endDate = item["End Date"] || item.endDate || item["วันที่สิ้นสุด"] || item._col5;
        const parsedEnd = endDate ? parseDate(endDate) : null;
        if (parsedEnd) {
          const deptNorm = typeof normalizeDeptString === "function" ? normalizeDeptString(itemDept) : itemDept.toLowerCase();
          if (!deptExtensionEndDateMap[deptNorm] || parsedEnd > deptExtensionEndDateMap[deptNorm]) {
            deptExtensionEndDateMap[deptNorm] = parsedEnd;
          }
        }
      }
    });
  }

  // Helper to extract date value from a raw Main_Audit row
  const getRawDate = (rawRow, colKey, colIdx) => {
    if (!rawRow) return "";
    if (typeof getRowDateVal === "function") {
      return getRowDateVal(rawRow, colKey, colIdx);
    }
    if (rawRow[colKey] && String(rawRow[colKey]).trim() !== "" && rawRow[colKey] !== "-") return String(rawRow[colKey]).trim();
    if (colIdx !== undefined) {
      if (rawRow[`_col${colIdx}`] && String(rawRow[`_col${colIdx}`]).trim() !== "" && rawRow[`_col${colIdx}`] !== "-") return String(rawRow[`_col${colIdx}`]).trim();
      if (rawRow[`col_${colIdx}`] && String(rawRow[`col_${colIdx}`]).trim() !== "" && rawRow[`col_${colIdx}`] !== "-") return String(rawRow[`col_${colIdx}`]).trim();
    }
    return "";
  };

  // Helper to check if a date value is effective as of today (today >= date)
  const checkEffectiveDate = (val) => {
    if (typeof isDateEffective === "function") {
      return isDateEffective(val, today);
    }
    if (!val) return false;
    const str = String(val).trim();
    if (!str || str === "-") return false;
    if (str.includes("ไม่มีข้อเสนอแนะ")) return true;
    const p = parseDate(str);
    if (!p || isNaN(p.getTime())) return false;
    const d = new Date(p);
    d.setHours(0, 0, 0, 0);
    return today >= d;
  };

  // Deduplicate and merge rawAuditList rows per (dept, year)
  const findMergedRawRow = (deptName, yr) => {
    if (!Array.isArray(rawAuditList)) return null;
    let merged = null;
    rawAuditList.forEach(r => {
      const rYr = String(r["ปีงบประมาณ"] || r["ปี"] || r._col1 || "").trim();
      const rDept = String(r["ส่วนงาน"] || r._col0 || "").trim();
      const sameDept = typeof isSameDepartment === "function"
        ? isSameDepartment(rDept, deptName)
        : rDept.toLowerCase() === String(deptName).trim().toLowerCase();
      if (rYr === String(yr) && sameDept) {
        if (!merged) {
          merged = { ...r };
        } else {
          Object.keys(r).forEach(k => {
            if (r[k] && String(r[k]).trim() !== "" && r[k] !== "-" && (!merged[k] || merged[k] === "" || merged[k] === "-")) {
              merged[k] = r[k];
            }
          });
        }
      }
    });
    return merged;
  };

  // Classify a unit/project into the 7 Executive Summary statuses strictly comparing every date against today
  const classify7Status = (deptName, team, yr, rawRow) => {
    if (!rawRow) {
      return {
        bucket: "unstarted",
        item: { name: deptName, team: team, year: yr, detail: "" }
      };
    }

    const dateG = getRawDate(rawRow, "วันที่เริ่มตรวจสอบ", 6);
    const dateH = getRawDate(rawRow, "วันที่สิ้นสุดการตรวจสอบ", 7);
    const dateK = getRawDate(rawRow, "วันที่ปิดตรวจ", 10);
    const dateL = getRawDate(rawRow, "วันที่เสนออธิการบดี_รายงาน", 11);
    const dateN = getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_รายงาน", 13);
    const dateO = getRawDate(rawRow, "วันที่เสนอ_คตส", 14);
    const dateR = getRawDate(rawRow, "วันที่หน่วยรับตรวจชี้แจง", 17);
    const dateS = getRawDate(rawRow, "วันที่เสนออธิการบดี_ชี้แจง", 18);
    const dateT = getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์", 19) || getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_ชี้แจง", 19);

    const isNoRec = [dateR, dateS, dateT].some(v => v && String(v).includes("ไม่มีข้อเสนอแนะ"));

    const effT = checkEffectiveDate(dateT);
    const effS = checkEffectiveDate(dateS);
    const effR = checkEffectiveDate(dateR);
    const effO = checkEffectiveDate(dateO);
    const effN = checkEffectiveDate(dateN);
    const effL = checkEffectiveDate(dateL);
    const effK = checkEffectiveDate(dateK);
    const effG = checkEffectiveDate(dateG);

    // Check effective audit end date H (also respecting any approved extension end date)
    let effH = checkEffectiveDate(dateH);
    if (effH) {
      const deptNorm = typeof normalizeDeptString === "function" ? normalizeDeptString(deptName) : String(deptName).toLowerCase();
      const approvedDelayEnd = deptExtensionEndDateMap[deptNorm];
      if (approvedDelayEnd) {
        const dDelay = new Date(approvedDelayEnd);
        dDelay.setHours(0, 0, 0, 0);
        if (today < dDelay) {
          effH = false;
        }
      }
    }

    const fmtDate = (v) => (v && !String(v).includes("ไม่มีข้อเสนอแนะ")) ? formatDateDMY(v) : "";

    if (isNoRec || effT || effS || effR) {
      let detail = "เสร็จสมบูรณ์";
      if (isNoRec) detail = "เสร็จสมบูรณ์ (ไม่มีข้อเสนอแนะ)";
      else if (effT) detail = `เสร็จสมบูรณ์ (แจ้งชี้แจงหน่วยรับตรวจแล้ว) (${fmtDate(dateT)})`;
      else if (effS) detail = `ชี้แจงผล:เสนออธิการบดี (${fmtDate(dateS)})`;
      else if (effR) detail = `ชี้แจงผล:หน่วยรับตรวจชี้แจง (${fmtDate(dateR)})`;
      return { bucket: "completed", item: { name: deptName, team, year: yr, detail } };
    }

    if (effO || effN || effL) {
      let detail = "รายงานผลการตรวจสอบต่ออธิการบดีแล้ว";
      if (effO) detail = `รายงานผล:เสนอ คตส. (${fmtDate(dateO)})`;
      else if (effN) detail = `รายงานผล:แจ้งหน่วยรับตรวจ (${fmtDate(dateN)})`;
      else if (effL) detail = `รายงานผล:เสนออธิการบดี (${fmtDate(dateL)})`;
      return { bucket: "reportedPresident", item: { name: deptName, team, year: yr, detail } };
    }

    if (effK) {
      return { bucket: "closingSummary", item: { name: deptName, team, year: yr, detail: `ระหว่างตรวจสอบ:ประชุมปิดตรวจ (${fmtDate(dateK)})` } };
    }

    if (effH) {
      return { bucket: "draftingReport", item: { name: deptName, team, year: yr, detail: `ระหว่างร่างรายงาน (${fmtDate(dateH)})` } };
    }

    if (effG) {
      return { bucket: "auditing", item: { name: deptName, team, year: yr, detail: `ระหว่างการตรวจสอบ (${fmtDate(dateG)})` } };
    }

    return {
      bucket: "unstarted",
      item: { name: deptName, team, year: yr, detail: "" }
    };
  };

  // Classify an "งานตรวจสอบอื่น" project into the 3 checklist statuses strictly comparing against today:
  // - ตรวจสอบแล้วเสร็จ: Col L (or downstream N/O/R/S/T / ไม่มีข้อเสนอแนะ) has effective date <= today
  // - อยู่ระหว่างการตรวจสอบ: Col G has effective date <= today
  // - ยังไม่ได้ตรวจสอบ: Col G is empty or > today
  const classifyProject3Status = (rawRow) => {
    if (!rawRow) return "unstarted";
    const dateG = getRawDate(rawRow, "วันที่เริ่มตรวจสอบ", 6);
    const dateL = getRawDate(rawRow, "วันที่เสนออธิการบดี_รายงาน", 11);
    const dateN = getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_รายงาน", 13);
    const dateO = getRawDate(rawRow, "วันที่เสนอ_คตส", 14);
    const dateR = getRawDate(rawRow, "วันที่หน่วยรับตรวจชี้แจง", 17);
    const dateS = getRawDate(rawRow, "วันที่เสนออธิการบดี_ชี้แจง", 18);
    const dateT = getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์", 19) || getRawDate(rawRow, "วันที่แจ้งหน่วยรับตรวจ_ชี้แจง", 19);

    const isNoRec = [dateR, dateS, dateT].some(v => v && String(v).includes("ไม่มีข้อเสนอแนะ"));

    if (isNoRec || checkEffectiveDate(dateL) || checkEffectiveDate(dateN) || checkEffectiveDate(dateO) || checkEffectiveDate(dateR) || checkEffectiveDate(dateS) || checkEffectiveDate(dateT)) {
      return "completed";
    }
    if (checkEffectiveDate(dateG)) {
      return "in_progress";
    }
    return "unstarted";
  };

  // Helper to build a stats bucket object for a list of planned items
  const buildStatsForItems = (yr, plannedList, isProjectGroup = false) => {
    const completed = [];
    const reportedPresident = [];
    const reportedMerged = [];
    const closingSummary = [];
    const draftingReport = [];
    const auditing = [];
    const unstarted = [];
    const projectChecklistRows = [];

    plannedList.forEach(entry => {
      const rawRow = findMergedRawRow(entry.name, yr);
      const effectiveTeam = (rawRow && (rawRow["ทีม"] || rawRow._col2))
        ? String(rawRow["ทีม"] || rawRow._col2).replace(/^ทีม\s*/, "").trim()
        : String(entry.team || "1").replace(/^ทีม\s*/, "").trim();

      const res = classify7Status(entry.name, effectiveTeam, yr, rawRow);
      if (res.bucket === "completed") {
        completed.push(res.item);
        reportedMerged.push(res.item);
      } else if (res.bucket === "reportedPresident") {
        reportedPresident.push(res.item);
        reportedMerged.push(res.item);
      } else if (res.bucket === "closingSummary") closingSummary.push(res.item);
      else if (res.bucket === "draftingReport") draftingReport.push(res.item);
      else if (res.bucket === "auditing") auditing.push(res.item);
      else unstarted.push(res.item);

      if (isProjectGroup) {
        const simpleStatus = classifyProject3Status(rawRow);
        projectChecklistRows.push({
          name: entry.name,
          team: effectiveTeam,
          year: yr,
          status: simpleStatus, // 'completed' | 'in_progress' | 'unstarted'
          remark: projectRemarks[entry.name] !== undefined ? String(projectRemarks[entry.name]).trim() : ""
        });
      }
    });

    const totalPlanned = plannedList.length;

    return {
      year: yr,
      totalPlanned: totalPlanned,
      completed,
      reportedPresident,
      reportedMerged,
      closingSummary,
      draftingReport,
      auditing,
      unstarted,
      projectChecklistRows,
      unstartedByTeam: {
        "1": unstarted.filter(u => String(u.team).replace(/^ทีม\s*/, "") === "1"),
        "2": unstarted.filter(u => String(u.team).replace(/^ทีม\s*/, "") === "2"),
        "3": unstarted.filter(u => String(u.team).replace(/^ทีม\s*/, "") === "3"),
        "4": unstarted.filter(u => !["1", "2", "3"].includes(String(u.team).replace(/^ทีม\s*/, "")))
      }
    };
  };

  // Build separate per-year statistics maps for Regular Units vs Other Audits (Projects)
  const regularStatsMap = {};
  const projectStatsMap = {};
  const projectActiveYears = [];
  const cleanSelectedTeam = selectedTeam !== "ALL" ? String(selectedTeam).replace(/^ทีม\s*/, "").trim() : "ALL";

  activeYears.forEach(yr => {
    const plannedForYr = (parsedSchema.departmentsByYear && parsedSchema.departmentsByYear[yr])
      ? [...parsedSchema.departmentsByYear[yr]]
      : [];

    let regularPlanned = plannedForYr.filter(d => !d.isProject);
    let projectPlanned = plannedForYr.filter(d => d.isProject);

    // Also include any ad-hoc rows in Main_Audit for this year not present in Master_Lists
    if (Array.isArray(rawAuditList)) {
      rawAuditList.forEach(r => {
        const rYr = String(r["ปีงบประมาณ"] || r["ปี"] || r._col1 || "").trim();
        const rDept = String(r["ส่วนงาน"] || r._col0 || "").trim();
        if (rYr !== String(yr) || !rDept) return;
        const alreadyKnown = plannedForYr.some(p =>
          typeof isSameDepartment === "function" ? isSameDepartment(p.name, rDept) : p.name.toLowerCase() === rDept.toLowerCase()
        );
        if (!alreadyKnown) {
          const rTeam = String(r["ทีม"] || r._col2 || "1").replace(/^ทีม\s*/, "").trim() || "1";
          const isProj = !["1", "2", "3"].includes(rTeam);
          const extraObj = { name: rDept, team: rTeam, year: yr, isProject: isProj };
          if (isProj) {
            if (!projectPlanned.some(p => p.name === rDept)) projectPlanned.push(extraObj);
          } else {
            if (!regularPlanned.some(p => p.name === rDept)) regularPlanned.push(extraObj);
          }
        }
      });
    }

    // Apply team filter if user selected a specific team on the dashboard
    if (cleanSelectedTeam !== "ALL") {
      regularPlanned = regularPlanned.filter(d => String(d.team || "").replace(/^ทีม\s*/, "").trim() === cleanSelectedTeam);
      projectPlanned = projectPlanned.filter(d => String(d.team || "").replace(/^ทีม\s*/, "").trim() === cleanSelectedTeam);
    }

    regularStatsMap[yr] = buildStatsForItems(yr, regularPlanned, false);
    projectStatsMap[yr] = buildStatsForItems(yr, projectPlanned, true);

    if (projectPlanned.length > 0) {
      projectActiveYears.push(yr);
    }
  });

  const hasAnyProjects = projectActiveYears.length > 0;

  // Line 3 Header Fiscal Year Text
  const yearText = !isMultiYear
    ? `ปีงบประมาณ พ.ศ. ${activeYears[0]}`
    : `ปีงบประมาณ พ.ศ. ${activeYears.join(' - ')}`;

  const projectYearText = projectActiveYears.length === 1
    ? `ปีงบประมาณ พ.ศ. ${projectActiveYears[0]}`
    : (projectActiveYears.length > 1 ? `ปีงบประมาณ พ.ศ. ${projectActiveYears.join(' - ')}` : yearText);

  const todayStr = formatDateDMY(new Date());

  // Reusable Executive Summary Table builder (7 statuses by default, or 6 statuses when mergeReportedStatus is checked)
  const buildExecutiveSummaryTableHTML = (statsMap, yearsList, unitLabel, row1Title) => {
    const isMulti = yearsList.length > 1;
    const safePct = (num, denom) => (denom > 0 ? ((num / denom) * 100).toFixed(1) : "0.0") + "%";

    const sumField = (field) => yearsList.reduce((acc, yr) => {
      const s = statsMap[yr];
      if (!s) return acc;
      return acc + (field === "totalPlanned" ? s.totalPlanned : (s[field] ? s[field].length : 0));
    }, 0);

    const totalAll = sumField("totalPlanned");
    const totalCompleted = sumField("completed");
    const totalReported = sumField("reportedPresident");
    const totalReportedMerged = sumField("reportedMerged");
    const totalClosing = sumField("closingSummary");
    const totalDrafting = sumField("draftingReport");
    const totalAuditing = sumField("auditing");
    const totalUnstarted = sumField("unstarted");

    const buildRowSpecs = () => {
      if (mergeReportedStatus) {
        return [
          { bg: "#f6ecfc", border: "#d4b2e6", color: "#5e327a", pctColor: "#6b3e80", label: row1Title, key: "totalPlanned", isTotal: true, totalVal: totalAll },
          { bg: "#f0fdf4", border: "#cbd5e1", color: "#166534", pctColor: "#166534", label: "2. รายงานผลการตรวจสอบแล้ว", key: "reportedMerged", totalVal: totalReportedMerged },
          { bg: "#f7fee7", border: "#cbd5e1", color: "#3f6212", pctColor: "#3f6212", label: "3. ระหว่างสรุปปิดตรวจ", key: "closingSummary", totalVal: totalClosing },
          { bg: "#fefce8", border: "#cbd5e1", color: "#854d0e", pctColor: "#854d0e", label: "4. ระหว่างร่างรายงาน", key: "draftingReport", totalVal: totalDrafting },
          { bg: "#fff1f2", border: "#cbd5e1", color: "#9f1239", pctColor: "#9f1239", label: "5. ระหว่างเข้าตรวจ", key: "auditing", totalVal: totalAuditing },
          { bg: "#f8fafc", border: "#cbd5e1", color: "#475569", pctColor: "#475569", label: "6. ยังไม่ได้ดำเนินการ", key: "unstarted", totalVal: totalUnstarted }
        ];
      }
      return [
        { bg: "#f6ecfc", border: "#d4b2e6", color: "#5e327a", pctColor: "#6b3e80", label: row1Title, key: "totalPlanned", isTotal: true, totalVal: totalAll },
        { bg: "#f0fdf4", border: "#cbd5e1", color: "#166534", pctColor: "#166534", label: "2. ดำเนินการเสร็จสมบูรณ์ (ชี้แจงผลการดำเนินงานตามข้อเสนอแนะแล้ว)", key: "completed", totalVal: totalCompleted },
        { bg: "#f0fdf9", border: "#cbd5e1", color: "#065f46", pctColor: "#065f46", label: "3. รายงานผลการตรวจสอบต่ออธิการบดีแล้ว", key: "reportedPresident", totalVal: totalReported },
        { bg: "#f7fee7", border: "#cbd5e1", color: "#3f6212", pctColor: "#3f6212", label: "4. ระหว่างสรุปปิดตรวจ", key: "closingSummary", totalVal: totalClosing },
        { bg: "#fefce8", border: "#cbd5e1", color: "#854d0e", pctColor: "#854d0e", label: "5. ระหว่างร่างรายงาน", key: "draftingReport", totalVal: totalDrafting },
        { bg: "#fff1f2", border: "#cbd5e1", color: "#9f1239", pctColor: "#9f1239", label: "6. ระหว่างเข้าตรวจ", key: "auditing", totalVal: totalAuditing },
        { bg: "#f8fafc", border: "#cbd5e1", color: "#475569", pctColor: "#475569", label: "7. ยังไม่ได้ดำเนินการ", key: "unstarted", totalVal: totalUnstarted }
      ];
    };

    const rowSpecs = buildRowSpecs();

    if (isMulti) {
      const headerHTML = `
        <tr style="background-color: #B889CF; color: #ffffff;">
          <th style="padding: 8px 10px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; font-size: 10.5pt; text-align: left; vertical-align: middle; width: 34%; font-weight: bold;">สถานะการดำเนินงาน</th>
          ${yearsList.map(yr => `
            <th style="padding: 6px 3px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; font-size: 9pt; line-height: 1.2; width: 11%; font-weight: bold;">จำนวน<br>(${unitLabel})<br>${yr}</th>
            <th style="padding: 8px 4px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; font-size: 10pt; line-height: 1.25; width: 11%; font-weight: bold;">สัดส่วน (%)<br>${yr}</th>
          `).join('')}
          <th style="padding: 8px 4px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; font-size: 10pt; line-height: 1.25; width: 11%; font-weight: bold;">จำนวนรวม<br>(${yearsList.length} ปี)</th>
          <th style="padding: 8px 4px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; font-size: 10pt; line-height: 1.25; width: 11%; font-weight: bold;">สัดส่วนรวม<br>(%)</th>
        </tr>
      `;

      const bodyHTML = rowSpecs.map(r => `
        <tr style="background-color: ${r.bg};">
          <td style="padding: ${r.isTotal ? '8px 10px' : '7px 10px'}; border: 1px solid ${r.border}; font-weight: ${r.isTotal ? '800' : '700'}; font-size: ${r.isTotal ? '10.5pt' : '10pt'}; color: ${r.color}; line-height: 1.3; word-break: break-word;">${r.label}</td>
          ${yearsList.map(yr => {
            const s = statsMap[yr];
            const val = r.isTotal ? s.totalPlanned : (s[r.key] ? s[r.key].length : 0);
            const pctStr = r.isTotal ? (s.totalPlanned > 0 ? "100.0%" : "0.0%") : safePct(val, s.totalPlanned);
            return `
              <td style="padding: 7px 4px; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: 800; color: ${r.color};">${val}</td>
              <td style="padding: 7px 4px; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: 800; color: ${r.pctColor};">${pctStr}</td>
            `;
          }).join('')}
          <td style="padding: 7px 4px; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: 800; color: ${r.color};">${r.totalVal}</td>
          <td style="padding: 7px 4px; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: 800; color: ${r.pctColor};">${r.isTotal ? (totalAll > 0 ? "100.0%" : "0.0%") : safePct(r.totalVal, totalAll)}</td>
        </tr>
      `).join('');

      return { headerHTML, bodyHTML };
    }

    // Single Year Table
    const yr = yearsList[0] || "2570";
    const stats = statsMap[yr] || {
      totalPlanned: 0,
      completed: [], reportedPresident: [], reportedMerged: [], closingSummary: [], draftingReport: [], auditing: [], unstarted: []
    };

    const headerHTML = `
      <tr style="background-color: #B889CF; color: #ffffff;">
        <th style="padding: 9px 14px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; font-size: 11pt; text-align: left; vertical-align: middle; font-weight: bold;">สถานะการดำเนินงาน</th>
        <th style="padding: 7px 8px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; width: 160px; font-size: 10.5pt; font-weight: bold; line-height: 1.25;">
          <div style="text-align: center; margin: 0 auto; width: 100%;">จำนวน<br>(${unitLabel})</div>
        </th>
        <th style="padding: 7px 8px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; text-align: center !important; vertical-align: middle !important; width: 130px; font-size: 10.5pt; font-weight: bold; line-height: 1.25;">
          <div style="text-align: center; margin: 0 auto; width: 100%;">สัดส่วน<br>(%)</div>
        </th>
      </tr>
    `;

    const bodyHTML = rowSpecs.map(r => {
      const val = r.isTotal ? stats.totalPlanned : (stats[r.key] ? stats[r.key].length : 0);
      const pctStr = r.isTotal ? (stats.totalPlanned > 0 ? "100.0%" : "0.0%") : safePct(val, stats.totalPlanned);
      return `
      <tr style="background-color: ${r.bg};">
        <td style="padding: ${r.isTotal ? '8px 14px' : '7px 14px'}; border: 1px solid ${r.border}; font-weight: bold; font-size: 10.5pt; color: ${r.color}; line-height: 1.3;">${r.label}</td>
        <td style="padding: ${r.isTotal ? '8px 8px' : '7px 8px'}; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: bold; font-size: 11pt; color: ${r.color};">${val}</td>
        <td style="padding: ${r.isTotal ? '8px 8px' : '7px 8px'}; border: 1px solid ${r.border}; text-align: center !important; vertical-align: middle !important; font-weight: bold; font-size: 11pt; color: ${r.pctColor};">${pctStr}</td>
      </tr>
      `;
    }).join('');

    return { headerHTML, bodyHTML };
  };

  // Build Page 1 Table (Regular Units ONLY)
  const regularTable = buildExecutiveSummaryTableHTML(
    regularStatsMap,
    activeYears,
    "ส่วนงาน",
    "1. จำนวนหน่วยรับตรวจทั้งหมด ตามแผนการตรวจสอบประจำปี"
  );

  // Build Page 2 Table (Other Audits / Projects ONLY, if any)
  const projectTable = hasAnyProjects
    ? buildExecutiveSummaryTableHTML(
        projectStatsMap,
        projectActiveYears,
        "โครงการ",
        "1. จำนวนงานตรวจสอบอื่นทั้งหมด ตามแผนการตรวจสอบประจำปี"
      )
    : null;

  // Compute default subtitles if user left them empty
  const combinedRegularPlanned = activeYears.reduce((sum, yr) => sum + (regularStatsMap[yr] ? regularStatsMap[yr].totalPlanned : 0), 0);
  const combinedProjectPlanned = projectActiveYears.reduce((sum, yr) => sum + (projectStatsMap[yr] ? projectStatsMap[yr].totalPlanned : 0), 0);

  const resolvedRegularSubtitle = executiveSummarySubtitle || (isMultiYear
    ? `หน่วยรับตรวจตามแผนประจำปี ${activeYears.join(' - ')} จำนวนรวม ${combinedRegularPlanned} ส่วนงาน`
    : `หน่วยรับตรวจตามแผนประจำปี ${activeYears[0] || '2570'} จำนวน ${combinedRegularPlanned} ส่วนงาน`);

  const resolvedProjectSubtitle = projectSummarySubtitle || (projectActiveYears.length > 1
    ? `งานตรวจสอบอื่น ประจำปีงบประมาณ พ.ศ. ${projectActiveYears.join(' - ')} จำนวนรวม ${combinedProjectPlanned} โครงการ`
    : `งานตรวจสอบอื่น ประจำปีงบประมาณ พ.ศ. ${projectActiveYears[0] || activeYears[0] || '2570'} จำนวน ${combinedProjectPlanned} โครงการ`);

  // Build Section 2 Page Blocks (Regular Units Active & Completed)
  const buildSection2Pages = (yr, stats) => {
    const yrPct = (count) => (stats.totalPlanned > 0 ? ((count / stats.totalPlanned) * 100).toFixed(1) : "0.0") + "%";

    const mergedItems = stats.reportedMerged || [...(stats.completed || []), ...(stats.reportedPresident || [])];

    const allCategories = mergeReportedStatus
      ? [
          {
            num: 2,
            title: `2. รายงานผลการตรวจสอบแล้ว (${mergedItems.length} ส่วนงาน - ${yrPct(mergedItems.length)})`,
            headerBg: "#86E3CE",
            headerColor: "#0E5C4B",
            bodyBg: "#EFFCF9",
            borderColor: "#86E3CE",
            items: mergedItems
          },
          {
            num: 3,
            title: `3. ระหว่างสรุปปิดตรวจ (${stats.closingSummary.length} ส่วนงาน - ${yrPct(stats.closingSummary.length)})`,
            headerBg: "#D0E6A5",
            headerColor: "#3D5A14",
            bodyBg: "#F6FBF0",
            borderColor: "#D0E6A5",
            items: stats.closingSummary
          },
          {
            num: 4,
            title: `4. ระหว่างร่างรายงาน (${stats.draftingReport.length} ส่วนงาน - ${yrPct(stats.draftingReport.length)})`,
            headerBg: "#FFDD94",
            headerColor: "#7A5200",
            bodyBg: "#FFF9EC",
            borderColor: "#FFDD94",
            items: stats.draftingReport
          },
          {
            num: 5,
            title: `5. ระหว่างเข้าตรวจ (${stats.auditing.length} ส่วนงาน - ${yrPct(stats.auditing.length)})`,
            headerBg: "#FA897B",
            headerColor: "#9A2C1E",
            bodyBg: "#FFF0EE",
            borderColor: "#FA897B",
            items: stats.auditing
          }
        ]
      : [
          {
            num: 2,
            title: `2. ดำเนินการเสร็จสมบูรณ์ (ชี้แจงผลการดำเนินงานตามข้อเสนอแนะแล้ว) (${stats.completed.length} ส่วนงาน - ${yrPct(stats.completed.length)})`,
            headerBg: "#86E3CE",
            headerColor: "#0E5C4B",
            bodyBg: "#EFFCF9",
            borderColor: "#86E3CE",
            items: stats.completed
          },
          {
            num: 3,
            title: `3. รายงานผลการตรวจสอบต่ออธิการบดีแล้ว (${stats.reportedPresident.length} ส่วนงาน - ${yrPct(stats.reportedPresident.length)})`,
            headerBg: "#A7F3D0",
            headerColor: "#065F46",
            bodyBg: "#F0FDF4",
            borderColor: "#6EE7B7",
            items: stats.reportedPresident
          },
          {
            num: 4,
            title: `4. ระหว่างสรุปปิดตรวจ (${stats.closingSummary.length} ส่วนงาน - ${yrPct(stats.closingSummary.length)})`,
            headerBg: "#D0E6A5",
            headerColor: "#3D5A14",
            bodyBg: "#F6FBF0",
            borderColor: "#D0E6A5",
            items: stats.closingSummary
          },
          {
            num: 5,
            title: `5. ระหว่างร่างรายงาน (${stats.draftingReport.length} ส่วนงาน - ${yrPct(stats.draftingReport.length)})`,
            headerBg: "#FFDD94",
            headerColor: "#7A5200",
            bodyBg: "#FFF9EC",
            borderColor: "#FFDD94",
            items: stats.draftingReport
          },
          {
            num: 6,
            title: `6. ระหว่างเข้าตรวจ (${stats.auditing.length} ส่วนงาน - ${yrPct(stats.auditing.length)})`,
            headerBg: "#FA897B",
            headerColor: "#9A2C1E",
            bodyBg: "#FFF0EE",
            borderColor: "#FA897B",
            items: stats.auditing
          }
        ];

    const renderCardHTML = (cat, items, isContinuation = false) => {
      const cardTitle = isContinuation ? `${cat.title} (ต่อ)` : cat.title;
      const isLandscape = orientation === 'landscape';
      const compactHeaderPadding = !includeStatusDetails ? (isLandscape ? '3px 8px' : '4px 8px') : '5px 10px';
      const compactHeaderFontSize = !includeStatusDetails ? (isLandscape ? '8.5pt' : '9.5pt') : '10pt';
      const compactBodyPadding = !includeStatusDetails ? (isLandscape ? '2px 5px' : '4px 6px') : '6px 8px';
      const cardMarginBottom = !includeStatusDetails ? (isLandscape ? '4px' : '6px') : '8px';

      return `
        <div style="margin-bottom: ${cardMarginBottom}; border: 1.5px solid ${cat.borderColor}; border-radius: 5px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: ${cat.headerBg}; padding: ${compactHeaderPadding}; font-weight: 800; font-size: ${compactHeaderFontSize}; color: ${cat.headerColor}; border-bottom: 1px solid ${cat.borderColor}; font-family: 'Sarabun', sans-serif;">
            ${cardTitle}
          </div>
          <div style="padding: ${compactBodyPadding}; background-color: ${cat.bodyBg};">
            ${renderCategoryListHTML(items, includeStatusDetails, orientation)}
          </div>
        </div>
      `;
    };

    if (!includeStatusDetails) {
      // Single Page Mode for Section 2 when no status details: All active categories in 1 page!
      const activeCards = allCategories
        .filter(cat => cat.items && cat.items.length > 0)
        .map(cat => renderCardHTML(cat, cat.items));

      const isLandscape = orientation === 'landscape';
      return [`
        <div style="margin-bottom: ${isLandscape ? '6px' : '10px'}; border: 2px solid #B889CF; border-radius: 6px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: #f6ecfc; padding: ${isLandscape ? '4px 10px' : '6px 12px'}; font-weight: 800; font-size: ${isLandscape ? '10pt' : '11pt'}; color: #5e327a; border-bottom: 1px solid #B889CF; font-family: 'Sarabun', sans-serif;">
            📅 รายละเอียดงานตรวจสอบ หน่วยรับตรวจตามแผนประจำปี พ.ศ. ${yr} (ทั้งหมด ${stats.totalPlanned} ส่วนงาน)
          </div>
          <div style="padding: ${isLandscape ? '4px 6px' : '6px 8px'}; background-color: #ffffff;">
            ${activeCards.length > 0 ? activeCards.join('') : `<div style="color: #94a3b8; font-style: italic; font-size: 9.5pt; padding: 10px 6px; text-align: center; font-family: 'Sarabun', sans-serif;">- ยังไม่มีส่วนงานที่อยู่ระหว่างดำเนินการหรือเสร็จสมบูรณ์ -</div>`}
          </div>
        </div>
      `];
    }

    let MAX_PAGE_ROWS = 12;
    let colsForPaging = 2;

    if (includeStatusDetails) {
      if (orientation === 'landscape') {
        MAX_PAGE_ROWS = 8;   // 8 rows * 3 cols = 24 items per page
        colsForPaging = 3;
      } else {
        MAX_PAGE_ROWS = 12;  // 12 rows * 2 cols = 24 items per page
        colsForPaging = 2;
      }
    } else {
      if (orientation === 'landscape') {
        MAX_PAGE_ROWS = 16;
        colsForPaging = 5;
      } else {
        MAX_PAGE_ROWS = 22;
        colsForPaging = 3;
      }
    }

    const pages = [];
    let currentPageCards = [];
    let currentRows = 0;

    allCategories.forEach(cat => {
      if (!cat.items || cat.items.length === 0) return;

      let remainingItems = [...cat.items];
      let isFirstChunk = true;

      while (remainingItems.length > 0) {
        const itemRows = Math.ceil(remainingItems.length / colsForPaging);
        const cardRows = itemRows + 2;

        if (currentRows + cardRows <= MAX_PAGE_ROWS || currentRows === 0) {
          currentPageCards.push(renderCardHTML(cat, remainingItems, !isFirstChunk));
          currentRows += cardRows;
          remainingItems = [];
        } else {
          const availableItemRows = Math.max(MAX_PAGE_ROWS - currentRows - 2, 0);
          const availableItems = availableItemRows * colsForPaging;

          if (availableItems >= 4 && remainingItems.length > availableItems) {
            const chunk = remainingItems.slice(0, availableItems);
            remainingItems = remainingItems.slice(availableItems);
            currentPageCards.push(renderCardHTML(cat, chunk, !isFirstChunk));
            isFirstChunk = false;

            pages.push(currentPageCards);
            currentPageCards = [];
            currentRows = 0;
          } else {
            if (currentPageCards.length > 0) {
              pages.push(currentPageCards);
              currentPageCards = [];
              currentRows = 0;
            }
            const freshMaxItemRows = Math.max(MAX_PAGE_ROWS - 2, 2);
            const freshMaxItems = freshMaxItemRows * colsForPaging;
            if (remainingItems.length > freshMaxItems) {
              const chunk = remainingItems.slice(0, freshMaxItems);
              remainingItems = remainingItems.slice(freshMaxItems);
              currentPageCards.push(renderCardHTML(cat, chunk, !isFirstChunk));
              isFirstChunk = false;
              pages.push(currentPageCards);
              currentPageCards = [];
              currentRows = 0;
            } else {
              currentPageCards.push(renderCardHTML(cat, remainingItems, !isFirstChunk));
              currentRows += Math.ceil(remainingItems.length / colsForPaging) + 2;
              remainingItems = [];
            }
          }
        }
      }
    });

    if (currentPageCards.length > 0) {
      pages.push(currentPageCards);
    }

    if (pages.length === 0) {
      return [`
        <div style="margin-bottom: 10px; border: 2px solid #B889CF; border-radius: 6px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: #f6ecfc; padding: 5px 10px; font-weight: 800; font-size: 10.5pt; color: #5e327a; border-bottom: 1px solid #B889CF; font-family: 'Sarabun', sans-serif;">
            📅 รายละเอียดงานตรวจสอบ หน่วยรับตรวจตามแผนประจำปี พ.ศ. ${yr} (ทั้งหมด ${stats.totalPlanned} ส่วนงาน)
          </div>
          <div style="padding: 12px 10px; background-color: #ffffff; color: #94a3b8; font-style: italic; font-size: 9.5pt; text-align: center; font-family: 'Sarabun', sans-serif;">
            - ยังไม่มีส่วนงานที่อยู่ระหว่างดำเนินการหรือเสร็จสมบูรณ์ -
          </div>
        </div>
      `];
    }

    return pages.map((cardsHTML, pIdx) => `
      <div style="margin-bottom: 10px; border: 2px solid #B889CF; border-radius: 6px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
        <div style="background-color: #f6ecfc; padding: 5px 10px; font-weight: 800; font-size: 10.5pt; color: #5e327a; border-bottom: 1px solid #B889CF; font-family: 'Sarabun', sans-serif;">
          📅 รายละเอียดงานตรวจสอบ หน่วยรับตรวจตามแผนประจำปี พ.ศ. ${yr} (ทั้งหมด ${stats.totalPlanned} ส่วนงาน)${pIdx > 0 ? ' (ต่อ)' : ''}
        </div>
        <div style="padding: 6px 8px; background-color: #ffffff;">
          ${cardsHTML.join('')}
        </div>
      </div>
    `);
  };

  const section2PageBlocks = [];
  activeYears.forEach(yr => {
    const stats = regularStatsMap[yr];
    const yrBlocks = buildSection2Pages(yr, stats);
    yrBlocks.forEach(b => section2PageBlocks.push(b));
  });

  // Build Section 3 Page Blocks (Unstarted Regular Units by Team 1, 2, 3)
  const section3PageBlocks = [];
  activeYears.forEach(yr => {
    const stats = regularStatsMap[yr];
    const yrPct = (count) => (stats.totalPlanned > 0 ? ((count / stats.totalPlanned) * 100).toFixed(1) : "0.0") + "%";
    const headerTitle = `📅 รายชื่อหน่วยรับตรวจที่ยังไม่ได้ดำเนินการ ปีงบประมาณ พ.ศ. ${yr} (รวม ${stats.unstarted.length} ส่วนงาน - ${yrPct(stats.unstarted.length)})`;

    const t1 = stats.unstartedByTeam["1"] || [];
    const t2 = stats.unstartedByTeam["2"] || [];
    const t3 = stats.unstartedByTeam["3"] || [];
    const t4 = stats.unstartedByTeam["4"] || [];
    const totalCount = t1.length + t2.length + t3.length + t4.length;
    const splitThreshold = orientation === 'landscape' ? 48 : 28;

    const secondHalfTeams = t4.length > 0 ? { "3": t3, "4": t4 } : { "3": t3 };
    const allTeamsMap = t4.length > 0 ? { "1": t1, "2": t2, "3": t3, "4": t4 } : { "1": t1, "2": t2, "3": t3 };

    if (totalCount > splitThreshold) {
      section3PageBlocks.push(`
        <div style="margin-bottom: 10px; border: 2px solid #B889CF; border-radius: 8px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: #B889CF; color: #ffffff; padding: 6px 12px; font-weight: 800; font-size: 11pt; font-family: 'Sarabun', sans-serif;">
            ${headerTitle}
          </div>
          <div style="padding: 8px; background-color: #fdf8ff;">
            ${renderTeamsListHTML({ "1": t1, "2": t2 }, orientation)}
          </div>
        </div>
      `);

      section3PageBlocks.push(`
        <div style="margin-bottom: 10px; border: 2px solid #B889CF; border-radius: 8px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: #B889CF; color: #ffffff; padding: 6px 12px; font-weight: 800; font-size: 11pt; font-family: 'Sarabun', sans-serif;">
            ${headerTitle} (ต่อ)
          </div>
          <div style="padding: 8px; background-color: #fdf8ff;">
            ${renderTeamsListHTML(secondHalfTeams, orientation)}
          </div>
        </div>
      `);
    } else {
      section3PageBlocks.push(`
        <div style="margin-bottom: 10px; border: 2px solid #B889CF; border-radius: 8px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
          <div style="background-color: #B889CF; color: #ffffff; padding: 6px 12px; font-weight: 800; font-size: 11pt; font-family: 'Sarabun', sans-serif;">
            ${headerTitle}
          </div>
          <div style="padding: 8px; background-color: #fdf8ff;">
            ${renderTeamsListHTML(allTeamsMap, orientation)}
          </div>
        </div>
      `);
    }
  });

  // Build "งานตรวจสอบอื่น" Detail Table Page Blocks (13 projects checklist with 3 sub-columns + หมายเหตุ)
  const otherAuditDetailBlocks = [];
  projectActiveYears.forEach(yr => {
    const pStats = projectStatsMap[yr];
    if (!pStats || !pStats.projectChecklistRows || pStats.projectChecklistRows.length === 0) return;
    otherAuditDetailBlocks.push({
      year: yr,
      html: renderOtherAuditsTableHTML(yr, pStats.projectChecklistRows, orientation)
    });
  });

  // CTS Meeting text
  let ctsText = "";
  const meetingNum = (options.ctsMeetingNumber !== undefined && options.ctsMeetingNumber !== null)
    ? String(options.ctsMeetingNumber).trim()
    : "";

  if (meetingNum) {
    const cleanNum = meetingNum.includes("ครั้งที่") ? meetingNum : `ครั้งที่ ${meetingNum}`;
    ctsText = `การประชุมคณะกรรมการตรวจสอบ มหาวิทยาลัยเชียงใหม่ ${cleanNum}`;
  } else {
    ctsText = `การประชุมคณะกรรมการตรวจสอบ มหาวิทยาลัยเชียงใหม่`;
  }

  // Calculate Total Exact Pages in Document
  // Page 1: Regular Units Executive Summary
  // Next: Section 2 (Regular Units Active/Completed)
  // Next: Section 3 (Regular Units Unstarted)
  // Next (optional): Other Audits Executive Summary (right before the 13-project table)
  // Last (optional): Other Audits 13-Project Detail Table(s)
  const totalExactPages = 1 + section2PageBlocks.length + section3PageBlocks.length + (hasAnyProjects ? 1 : 0) + otherAuditDetailBlocks.length;
  let pageCounter = 1;

  // Build Full HTML Document with clean page-break-before structure
  let pagesHTML = '';

  const pageWrapperPadding = orientation === 'landscape' ? '10px 14px 10px 14px' : '12px 16px 14px 16px';
  const sectionTitleFontSize = orientation === 'landscape' ? '12pt' : '13pt';
  const sectionTitleMargin = orientation === 'landscape' ? '0 0 8px 0' : '0 0 10px 0';

  const renderTopHeaderBlock = (displayYearText) => `
      <!-- Header Title -->
      <div style="text-align: center; border-bottom: 3px solid #B889CF; padding-bottom: ${orientation === 'landscape' ? '6px' : '8px'}; margin-bottom: ${orientation === 'landscape' ? '10px' : '14px'};">
        <div style="margin: 0; font-size: ${orientation === 'landscape' ? '14pt' : '15pt'}; font-weight: bold; color: #5e327a; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          สรุปผลการปฏิบัติงานตามแผนการตรวจสอบ
        </div>
        <div style="margin: 3px 0 0 0; font-size: 10.5pt; font-weight: bold; color: #6b3e80; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          สำนักงานการตรวจสอบภายใน | ข้อมูล ณ วันที่ ${todayStr}
        </div>
        <div style="margin: 4px 0 0 0; font-size: 10.5pt; font-weight: bold; color: #5e327a; background-color: #f6ecfc; display: inline-block; padding: 3px 16px; border-radius: 6px; border: 1px solid #B889CF; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ${displayYearText}
        </div>
        <div style="margin: 4px 0 0 0; font-size: 10.5pt; font-weight: bold; color: #5e327a; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ${escapeHtmlForPdf(ctsText)}
        </div>
      </div>
  `;

  // Page 1: Executive Summary — Regular Annual Audit Units
  pagesHTML += `
    <div style="padding: ${pageWrapperPadding}; box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; font-family: 'Tahoma', 'Sarabun', sans-serif;">
      ${renderTopHeaderBlock(yearText)}

      <!-- Section 1 Title -->
      <div style="margin-bottom: ${orientation === 'landscape' ? '8px' : '12px'};">
        <div style="font-size: ${sectionTitleFontSize}; font-weight: bold; color: #5e327a; margin: 0 0 4px 0; padding-bottom: 3px; border-bottom: 2px solid #B889CF; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ส่วนที่ 1: หน้าสรุปภาพรวม (Executive Summary) — หน่วยรับตรวจตามแผนประจำปี
        </div>
        <p style="font-size: 10.5pt; color: #334155; font-weight: bold; margin: 0; line-height: 1.4; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ${escapeHtmlForPdf(resolvedRegularSubtitle)}
        </p>
      </div>

      <!-- Executive Summary Table (Regular Units) -->
      ${regularTable.headerHTML ? `<table style="width: 100%; border-collapse: collapse; text-align: left; font-size: ${orientation === 'landscape' ? '9.5pt' : '10pt'}; margin-bottom: 12px; table-layout: fixed; font-family: 'Tahoma', 'Sarabun', sans-serif !important;"><thead>${regularTable.headerHTML}</thead><tbody>${regularTable.bodyHTML}</tbody></table>` : ''}

      <div style="margin-top: 10px; border-top: 1px solid #e2e8f0; padding-top: 4px; text-align: right; font-size: 8.5pt; color: #64748b; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
        หน้า ${pageCounter++}/${totalExactPages} (หน้าสรุปภาพรวม - หน่วยรับตรวจตามแผนประจำปี)
      </div>
    </div>
  `;

  // Section 2 Pages (Regular Units Active & Completed)
  section2PageBlocks.forEach((blockHTML, bIdx) => {
    pagesHTML += `
      <div style="padding: ${pageWrapperPadding}; page-break-before: always; break-before: page; box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; font-family: 'Tahoma', 'Sarabun', sans-serif;">
        <div style="font-size: ${sectionTitleFontSize}; font-weight: bold; color: #5e327a; margin: ${sectionTitleMargin}; padding-bottom: 3px; border-bottom: 2px solid #B889CF; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ส่วนที่ 2: รายละเอียดสถานะงานตรวจสอบที่อยู่ระหว่างดำเนินการและเสร็จสมบูรณ์ (หน่วยรับตรวจตามแผนประจำปี)
        </div>
        
        ${blockHTML}

        <div style="margin-top: 8px; border-top: 1px solid #e2e8f0; padding-top: 4px; text-align: right; font-size: 8.5pt; color: #64748b; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          หน้า ${pageCounter++}/${totalExactPages} (รายชื่อหน่วยรับตรวจที่อยู่ระหว่างดำเนินการและเสร็จสมบูรณ์${bIdx > 0 ? ' - ต่อ' : ''})
        </div>
      </div>
    `;
  });

  // Section 3 Pages (Unstarted Regular Units by Team)
  section3PageBlocks.forEach((blockHTML, bIdx) => {
    pagesHTML += `
      <div style="padding: ${pageWrapperPadding}; page-break-before: always; break-before: page; box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; font-family: 'Tahoma', 'Sarabun', sans-serif;">
        <div style="font-size: ${sectionTitleFontSize}; font-weight: bold; color: #5e327a; margin: ${sectionTitleMargin}; padding-bottom: 3px; border-bottom: 2px solid #B889CF; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          ส่วนที่ 3: รายชื่อหน่วยรับตรวจที่ยังไม่ได้ดำเนินการ (แยกตามงานตรวจสอบ)
        </div>
        
        ${blockHTML}

        <div style="margin-top: 8px; border-top: 1px solid #e2e8f0; padding-top: 4px; text-align: right; font-size: 8.5pt; color: #64748b; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          หน้า ${pageCounter++}/${totalExactPages} (หน่วยรับตรวจที่ยังไม่ได้ดำเนินการ${bIdx > 0 ? ' - ต่อ' : ''})
        </div>
      </div>
    `;
  });

  // Executive Summary Page — Other Audits / Projects ("งานตรวจสอบอื่น")
  // Placed right after all Regular Units pages and right before the 13-project checklist table
  if (hasAnyProjects && projectTable) {
    pagesHTML += `
      <div style="padding: ${pageWrapperPadding}; page-break-before: always; break-before: page; box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; font-family: 'Tahoma', 'Sarabun', sans-serif;">
        ${renderTopHeaderBlock(projectYearText)}

        <!-- Project Summary Title -->
        <div style="margin-bottom: ${orientation === 'landscape' ? '8px' : '12px'};">
          <div style="font-size: ${sectionTitleFontSize}; font-weight: bold; color: #5e327a; margin: 0 0 4px 0; padding-bottom: 3px; border-bottom: 2px solid #B889CF; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
            ส่วนที่ 1: หน้าสรุปภาพรวม (Executive Summary) — งานตรวจสอบอื่น
          </div>
          <p style="font-size: 10.5pt; color: #334155; font-weight: bold; margin: 0; line-height: 1.4; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
            ${escapeHtmlForPdf(resolvedProjectSubtitle)}
          </p>
        </div>

        <!-- Executive Summary Table (Projects / Other Audits - 7 rows identical to Page 1) -->
        <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: ${orientation === 'landscape' ? '9.5pt' : '10pt'}; margin-bottom: 12px; table-layout: fixed; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          <thead>${projectTable.headerHTML}</thead>
          <tbody>${projectTable.bodyHTML}</tbody>
        </table>

        <div style="margin-top: 10px; border-top: 1px solid #e2e8f0; padding-top: 4px; text-align: right; font-size: 8.5pt; color: #64748b; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          หน้า ${pageCounter++}/${totalExactPages} (หน้าสรุปภาพรวม - งานตรวจสอบอื่น)
        </div>
      </div>
    `;
  }

  // Final Page(s): "งานตรวจสอบอื่น" 13-Project Detail Checklist Table
  otherAuditDetailBlocks.forEach((blockObj, oIdx) => {
    pagesHTML += `
      <div style="padding: ${pageWrapperPadding}; page-break-before: always; break-before: page; box-sizing: border-box; page-break-inside: avoid; break-inside: avoid; font-family: 'Tahoma', 'Sarabun', sans-serif;">
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin: ${sectionTitleMargin}; padding-bottom: 4px; border-bottom: 2px solid #B889CF;">
          <div style="font-size: ${sectionTitleFontSize}; font-weight: bold; color: #5e327a; line-height: 1.35; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
            งานตรวจสอบอื่น
          </div>
          <div style="font-size: 9.5pt; font-weight: bold; color: #6b3e80; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
            ปีงบประมาณ พ.ศ. ${blockObj.year} | ข้อมูล ณ วันที่ ${todayStr}
          </div>
        </div>
        
        ${blockObj.html}

        <div style="margin-top: 8px; border-top: 1px solid #e2e8f0; padding-top: 4px; text-align: right; font-size: 8.5pt; color: #64748b; font-family: 'Tahoma', 'Sarabun', sans-serif !important;">
          หน้า ${pageCounter++}/${totalExactPages} (รายละเอียดงานตรวจสอบอื่น${oIdx > 0 ? ' - ต่อ' : ''})
        </div>
      </div>
    `;
  });

  const htmlContent = `
    <style>
      .pdf-export-container, .pdf-export-container * {
        font-family: 'Sarabun', 'TH Sarabun New', sans-serif !important;
        box-sizing: border-box;
      }
      tr, td, table, .page-block {
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
    </style>
    <div class="pdf-export-container" style="font-family: 'Sarabun', 'TH Sarabun New', sans-serif !important; color: #1e293b; line-height: 1.45; font-size: 10.5pt; background: #ffffff; width: 100%; box-sizing: border-box;">
      ${pagesHTML}
    </div>
  `;

  // Create temporary container
  const element = document.createElement("div");
  element.innerHTML = htmlContent;
  document.body.appendChild(element);

  // Configure html2pdf options
  const opt = {
    margin: [6, 6, 6, 6],
    filename: `Internal_Audit_Report_${new Date().toISOString().slice(0, 10)}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      scrollY: 0,
      logging: false
    },
    jsPDF: { unit: 'mm', format: 'a4', orientation: orientation },
    pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', 'td', 'table', 'div'] }
  };

  if (window.html2pdf) {
    window.html2pdf().set(opt).from(element).save().then(() => {
      if (element.parentNode) document.body.removeChild(element);
    }).catch(err => {
      console.error("PDF generation failed:", err);
      if (element.parentNode) document.body.removeChild(element);
    });
  } else {
    // Print fallback
    const printWin = window.open('', '_blank');
    printWin.document.write(`<html><head><title>Audit Report</title></head><body style="font-family: 'Tahoma', sans-serif;">${htmlContent}</body></html>`);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
      if (element.parentNode) document.body.removeChild(element);
    }, 500);
  }
}

// Render the "งานตรวจสอบอื่น" checklist table (all 13 projects, 3 performance sub-columns with checkmarks, and custom remarks)
function renderOtherAuditsTableHTML(yr, projectRows, orientation = 'landscape') {
  const isLandscape = orientation === 'landscape';
  const rowPad = isLandscape ? '5px 8px' : '6px 8px';
  const fontSize = isLandscape ? '9pt' : '9.5pt';

  const checkSvg = (color) => `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle;">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
  `;

  let completedCount = 0;
  let inProgressCount = 0;
  let unstartedCount = 0;

  const bodyRowsHTML = projectRows.map((p, idx) => {
    if (p.status === "completed") completedCount++;
    else if (p.status === "in_progress") inProgressCount++;
    else unstartedCount++;

    const bg = idx % 2 === 0 ? "#ffffff" : "#faf5ff";

    return `
      <tr style="background-color: ${bg};">
        <td style="padding: ${rowPad}; border: 1px solid #cbd5e1; vertical-align: middle; font-size: ${fontSize}; color: #0f172a; line-height: 1.35;">
          <span style="color: #64748b; font-weight: 800; display: inline-block; min-width: 22px;">${idx + 1}.</span>
          <strong style="font-weight: 700; color: #0f172a;">${escapeHtmlForPdf(p.name)}</strong>
        </td>
        <td style="padding: ${rowPad}; border: 1px solid #cbd5e1; text-align: center !important; vertical-align: middle !important; background-color: ${p.status === 'completed' ? '#ecfdf5' : bg};">
          ${p.status === "completed" ? checkSvg("#059669") : ""}
        </td>
        <td style="padding: ${rowPad}; border: 1px solid #cbd5e1; text-align: center !important; vertical-align: middle !important; background-color: ${p.status === 'in_progress' ? '#fffbeb' : bg};">
          ${p.status === "in_progress" ? checkSvg("#d97706") : ""}
        </td>
        <td style="padding: ${rowPad}; border: 1px solid #cbd5e1; text-align: center !important; vertical-align: middle !important; background-color: ${p.status === 'unstarted' ? '#f8fafc' : bg};">
          ${p.status === "unstarted" ? checkSvg("#475569") : ""}
        </td>
        <td style="padding: ${rowPad}; border: 1px solid #cbd5e1; vertical-align: middle; font-size: ${isLandscape ? '8.5pt' : '9pt'}; color: #334155; line-height: 1.35; word-break: break-word;">
          ${escapeHtmlForPdf(p.remark || "")}
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div style="margin-bottom: 8px; border: 2px solid #B889CF; border-radius: 8px; overflow: hidden; page-break-inside: avoid; break-inside: avoid;">
      <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; font-family: 'Sarabun', sans-serif;">
        <colgroup>
          <col style="width: 39%;">
          <col style="width: 11%;">
          <col style="width: 11%;">
          <col style="width: 11%;">
          <col style="width: 28%;">
        </colgroup>
        <thead>
          <tr>
            <th style="width: 39%; padding: 8px 12px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; font-size: 10.5pt; font-weight: 800; text-align: left; vertical-align: middle;">
              <div style="text-align: left; color: #ffffff; line-height: 1.3;">งานตรวจสอบอื่น (จำนวน ${projectRows.length} โครงการ)</div>
            </th>
            <th colspan="3" style="width: 33%; padding: 0 !important; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; vertical-align: top;">
              <div style="padding: 6px 6px; border-bottom: 1px solid #965fb3; background-color: #B889CF; color: #ffffff; font-size: 10.5pt; font-weight: 800; text-align: center; line-height: 1.3;">
                ผลการดำเนินงาน
              </div>
              <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; padding: 0;">
                <tbody>
                  <tr>
                    <td style="width: 33.33%; padding: 5px 4px; border-right: 1px solid #965fb3; background-color: #a975c4; color: #ffffff; font-size: 8.5pt; font-weight: 700; text-align: center !important; vertical-align: middle; line-height: 1.25;">
                      ตรวจสอบ<br>แล้วเสร็จ
                    </td>
                    <td style="width: 33.33%; padding: 5px 4px; border-right: 1px solid #965fb3; background-color: #a975c4; color: #ffffff; font-size: 8.5pt; font-weight: 700; text-align: center !important; vertical-align: middle; line-height: 1.25;">
                      อยู่ระหว่าง<br>การตรวจสอบ
                    </td>
                    <td style="width: 33.34%; padding: 5px 4px; background-color: #a975c4; color: #ffffff; font-size: 8.5pt; font-weight: 700; text-align: center !important; vertical-align: middle; line-height: 1.25;">
                      ยังไม่ได้<br>ตรวจสอบ
                    </td>
                  </tr>
                </tbody>
              </table>
            </th>
            <th style="width: 28%; padding: 8px 10px; border: 1px solid #a372bb; background-color: #B889CF !important; color: #ffffff !important; font-size: 10.5pt; font-weight: 800; text-align: center !important; vertical-align: middle;">
              <div style="text-align: center; color: #ffffff; line-height: 1.3;">หมายเหตุ</div>
            </th>
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHTML}
          <tr style="background-color: #f6ecfc;">
            <td style="padding: 6px 10px; border: 1px solid #d4b2e6; font-weight: 800; font-size: 9.5pt; color: #5e327a; text-align: right;">
              รวมทั้งหมด (${projectRows.length} โครงการ)
            </td>
            <td style="padding: 6px 4px; border: 1px solid #d4b2e6; font-weight: 800; font-size: 10pt; color: #059669; text-align: center !important; vertical-align: middle;">
              ${completedCount}
            </td>
            <td style="padding: 6px 4px; border: 1px solid #d4b2e6; font-weight: 800; font-size: 10pt; color: #d97706; text-align: center !important; vertical-align: middle;">
              ${inProgressCount}
            </td>
            <td style="padding: 6px 4px; border: 1px solid #d4b2e6; font-weight: 800; font-size: 10pt; color: #475569; text-align: center !important; vertical-align: middle;">
              ${unstartedCount}
            </td>
            <td style="padding: 6px 8px; border: 1px solid #d4b2e6; font-size: 8.5pt; color: #64748b;"></td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

// Smart Thai word segmentation helper to prevent html2canvas line-wrap collisions
function formatDeptNameForPdf(name) {
  if (!name) return "";
  let str = String(name).trim();

  // Explicit line-broken mappings for compound CMU departments
  const knownMappings = {
    "ศูนย์บริการวิชาการและถ่ายทอดเทคโนโลยีการเกษตร คณะเกษตรศาสตร์": "ศูนย์บริการวิชาการ<br>และถ่ายทอดเทคโนโลยีการเกษตร<br>คณะเกษตรศาสตร์",
    "ศูนย์บริการวิทยาศาสตร์และเทคโนโลยี คณะวิทยาศาสตร์": "ศูนย์บริการวิทยาศาสตร์<br>และเทคโนโลยี คณะวิทยาศาสตร์",
    "สำนักงานมหาวิทยาลัย - ศูนย์บริหารจัดการเมืองเพื่อความยั่งยืน": "สำนักงานมหาวิทยาลัย -<br>ศูนย์บริหารจัดการเมืองเพื่อความยั่งยืน",
    "สำนักงานมหาวิทยาลัย-ศูนย์บริหารจัดการเมืองเพื่อความยั่งยืน": "สำนักงานมหาวิทยาลัย -<br>ศูนย์บริหารจัดการเมืองเพื่อความยั่งยืน",
    "ศูนย์บริหารจัดการเมืองเพื่อความยั่งยืน": "ศูนย์บริหารจัดการ<br>เมืองเพื่อความยั่งยืน",
    "สำนักงานบริหารและจัดการทรัพย์สิน": "สำนักงานบริหาร<br>และจัดการทรัพย์สิน",
    "สถาบันวิจัยวิทยาศาสตร์สุขภาพ": "สถาบันวิจัย<br>วิทยาศาสตร์สุขภาพ",
    "ศูนย์ส่งเสริมพฤฒพลังผู้สูงอายุ มช.": "ศูนย์ส่งเสริมพฤฒพลัง<br>ผู้สูงอายุ มช.",
    "ศูนย์นวัตกรรมและการจัดการความรู้ วิทยาลัยศิลปะ สื่อ และเทคโนโลยี": "ศูนย์นวัตกรรมและการจัดการความรู้<br>วิทยาลัยศิลปะ สื่อ และเทคโนโลยี",
    "ศูนย์วิจัยและบริการวิชาการนานาชาติ วิทยาลัยนานาชาตินวัตกรรมดิจิทัล": "ศูนย์วิจัยและบริการวิชาการนานาชาติ<br>วิทยาลัยนานาชาตินวัตกรรมดิจิทัล",
    "ศูนย์นวัตกรรมอาหารและบรรจุภัณฑ์": "ศูนย์นวัตกรรมอาหาร<br>และบรรจุภัณฑ์",
    "ศูนย์บริการเทคนิคการแพทย์คลินิก คณะเทคนิคการแพทย์": "ศูนย์บริการเทคนิคการแพทย์คลินิก<br>คณะเทคนิคการแพทย์",
    "อุทยานวิทยาศาสตร์และเทคโนโลยี": "อุทยานวิทยาศาสตร์<br>และเทคโนโลยี",
    "สถาบันวิศวกรรมชีวการแพทย์": "สถาบันวิศวกรรม<br>ชีวการแพทย์",
    "ศูนย์นวัตกรรมการจัดการ คณะบริหารธุรกิจ": "ศูนย์นวัตกรรมการจัดการ<br>คณะบริหารธุรกิจ",
    "ศูนย์ปฏิบัติการเภสัชชุมชน คณะเภสัชศาสตร์": "ศูนย์ปฏิบัติการเภสัชชุมชน<br>คณะเภสัชศาสตร์",
    "ศูนย์บริการพยาบาล คณะพยาบาลศาสตร์": "ศูนย์บริการพยาบาล<br>คณะพยาบาลศาสตร์",
    "หอพักพยาบาล คณะพยาบาลศาสตร์": "หอพักพยาบาล<br>คณะพยาบาลศาสตร์",
    "วิทยาลัยการศึกษาตลอดชีวิต": "วิทยาลัยการศึกษาตลอดชีวิต",
    "สำนักบริการเทคโนโลยีสารสนเทศ": "สำนักบริการ<br>เทคโนโลยีสารสนเทศ",
    "สำนักส่งเสริมศิลปวัฒนธรรมและล้านนาสร้างสรรค์": "สำนักส่งเสริมศิลปวัฒนธรรม<br>และล้านนาสร้างสรรค์",
    "คณะรัฐศาสตร์และรัฐประศาสนศาสตร์": "คณะรัฐศาสตร์<br>และรัฐประศาสนศาสตร์",
    "วิทยาลัยพหุวิทยาการและสหวิทยาการ": "วิทยาลัยพหุวิทยาการ<br>และสหวิทยาการ",
    "สถาบันวิจัยและพัฒนาพลังงานนครพิงค์": "สถาบันวิจัยและพัฒนา<br>พลังงานนครพิงค์",
    "ศูนย์นวัตกรรมและการจัดการเทคโนโลยีดิจิทัล": "ศูนย์นวัตกรรมและการจัดการ<br>เทคโนโลยีดิจิทัล",
    "ศูนย์ความเป็นเลิศด้านเวชศาสตร์แมว คณะสัตวแพทยศาสตร์": "ศูนย์ความเป็นเลิศด้านเวชศาสตร์แมว<br>คณะสัตวแพทยศาสตร์",
    "ศูนย์ความเป็นเลิศทางการแพทย์ คณะแพทยศาสตร์": "ศูนย์ความเป็นเลิศทางการแพทย์<br>คณะแพทยศาสตร์",
    "ศูนย์วิจัยทางคลินิค คณะแพทยศาสตร์": "ศูนย์วิจัยทางคลินิค<br>คณะแพทยศาสตร์",
    "ศูนย์ส่งเสริมพฤฒพลังผู้สูงอายุ": "ศูนย์ส่งเสริมพฤฒพลัง<br>ผู้สูงอายุ"
  };

  if (knownMappings[str]) {
    return knownMappings[str];
  }

  // Normalize newlines/spaces first
  str = str.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (knownMappings[str]) {
    return knownMappings[str];
  }

  // General regex for other possible names (ensuring มหาวิทยาลัย is never split)
  str = str.replace(/([^ มหา])(คณะ|วิทยาลัย|สำนัก|สถาบัน|ศูนย์|โรงเรียน|กอง|หอพัก|สถานี|อุทยาน)/g, '$1 $2');
  str = str.replace(/([^ ])(และถ่ายทอด|และบริการ|และการจัดการ|และจัดการ|และเทคโนโลยี|และบำรุง|และพัฒนา|และล้านนา|และรัฐประศาสนศาสตร์|และสหวิทยาการ|เพื่อความยั่งยืน|คลินิก)/g, '$1 $2');
  str = str.replace(/\s+/g, ' ').trim();
  return str;
}

function renderCategoryListHTML(items, includeStatusDetails = true, orientation = 'landscape') {
  if (!items || items.length === 0) {
    return `<div style="color: #94a3b8; font-style: italic; font-size: 8.5pt; padding: 2px 0; font-family: 'Sarabun', sans-serif;">- ไม่มีรายการในหมวดนี้ -</div>`;
  }

  // Determine column count based on orientation & details flag
  // In landscape: 5 columns without status details (fits all statuses in 1 page), 3 columns with status details
  // In portrait: 3 columns without status details, 2 columns with status details
  let cols = 3;
  if (orientation === 'landscape') {
    cols = includeStatusDetails ? 3 : 5;
  } else {
    cols = includeStatusDetails ? 2 : 3;
  }

  let colWidthPct = '33.33%';
  let numCellWidth = '20px';
  let numFontSize = '8pt';
  let textFontSize = '8.5pt';
  let textLineHeight = '1.35';
  let cellPadding = '2px 3px';

  if (cols === 5) {
    colWidthPct = '20%';
    numCellWidth = '16px';
    numFontSize = '7.5pt';
    textFontSize = '8pt';
    textLineHeight = '1.3';
    cellPadding = '1px 3px';
  } else if (cols === 4) {
    colWidthPct = '25%';
    numCellWidth = '18px';
    numFontSize = '8pt';
    textFontSize = '8.5pt';
    textLineHeight = '1.35';
    cellPadding = '2px 4px';
  } else if (cols === 3) {
    colWidthPct = '33.33%';
    numCellWidth = '20px';
    numFontSize = '8.5pt';
    textFontSize = '9pt';
    textLineHeight = '1.4';
    cellPadding = '3px 4px';
  } else if (cols === 2) {
    colWidthPct = '50%';
    numCellWidth = '22px';
    numFontSize = '8.5pt';
    textFontSize = '9.5pt';
    textLineHeight = '1.45';
    cellPadding = '4px 6px';
  }

  let rowsHTML = "";

  for (let i = 0; i < items.length; i += cols) {
    let cellsHTML = "";
    for (let c = 0; c < cols; c++) {
      const idx = i + c;
      const item = items[idx];
      if (item) {
        cellsHTML += `
          <td style="width: ${colWidthPct}; vertical-align: top; padding: ${cellPadding}; border-bottom: 1px dashed rgba(0, 0, 0, 0.08); box-sizing: border-box; font-family: 'Sarabun', sans-serif; overflow: hidden;">
            <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; padding: 0;">
              <tbody>
                <tr>
                  <td style="width: ${numCellWidth}; vertical-align: top; color: #64748b; font-weight: 800; font-size: ${numFontSize}; line-height: ${textLineHeight}; padding: 0;">
                    ${idx + 1}.
                  </td>
                  <td style="vertical-align: top; font-size: ${textFontSize}; line-height: ${textLineHeight}; color: #0f172a; word-break: break-word; overflow-wrap: anywhere; padding: 0;">
                    <strong style="font-weight: 700; color: #0f172a;">${formatDeptNameForPdf(item.name)}</strong>
                    ${(includeStatusDetails && item.detail) ? `
                      <div style="color: #475569; font-size: 7.5pt; font-weight: 500; line-height: 1.25; margin-top: 1px;">
                        (${escapeHtmlForPdf(item.detail)})
                      </div>
                    ` : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        `;
      } else {
        cellsHTML += `<td style="width: ${colWidthPct}; border-bottom: 1px dashed rgba(0, 0, 0, 0.08);"></td>`;
      }
    }
    rowsHTML += `<tr>${cellsHTML}</tr>`;
  }

  return `
    <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; padding: 0;">
      <tbody>
        ${rowsHTML}
      </tbody>
    </table>
  `;
}

function renderTeamsListHTML(teamsMap, orientation = 'landscape') {
  const teamLabels = {
    "1": "งานตรวจสอบ 1",
    "2": "งานตรวจสอบ 2",
    "3": "งานตรวจสอบ 3",
    "4": "งานตรวจสอบอื่น"
  };

  const isLandscape = orientation === 'landscape';
  const cols = isLandscape ? 4 : 2;
  const colWidthPct = cols === 4 ? '25%' : (cols === 3 ? '33.33%' : '50%');
  const numCellWidth = cols === 4 ? '18px' : '20px';
  const numFontSize = cols === 4 ? '8pt' : '8.5pt';
  const textFontSize = cols === 4 ? '8.5pt' : '9.5pt';
  const cellPadding = cols === 4 ? '2px 4px' : '3px 6px';

  return Object.keys(teamsMap).map(key => {
    const list = teamsMap[key] || [];
    const headerTitle = key === "4" ? `📌 งานตรวจสอบอื่น (${list.length} รายการ)` : `📌 ${teamLabels[key]} (${list.length} ส่วนงาน)`;

    let rowsHTML = "";
    for (let i = 0; i < list.length; i += cols) {
      let cellsHTML = "";
      for (let c = 0; c < cols; c++) {
        const idx = i + c;
        const u = list[idx];
        if (u) {
          cellsHTML += `
            <td style="width: ${colWidthPct}; vertical-align: top; padding: ${cellPadding}; border-bottom: 1px dashed rgba(0, 0, 0, 0.08); box-sizing: border-box; font-family: 'Sarabun', sans-serif; overflow: hidden;">
              <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; padding: 0;">
                <tbody>
                  <tr>
                    <td style="width: ${numCellWidth}; vertical-align: top; color: #64748b; font-weight: 800; font-size: ${numFontSize}; line-height: 1.35; padding: 0;">
                      ${idx + 1}.
                    </td>
                    <td style="vertical-align: top; font-size: ${textFontSize}; line-height: 1.35; color: #0f172a; word-break: break-word; overflow-wrap: anywhere; padding: 0;">
                      <strong style="font-weight: 700; color: #0f172a;">${formatDeptNameForPdf(u.name)}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
            </td>
          `;
        } else {
          cellsHTML += `<td style="width: ${colWidthPct}; border-bottom: 1px dashed rgba(0, 0, 0, 0.08);"></td>`;
        }
      }
      rowsHTML += `<tr>${cellsHTML}</tr>`;
    }

    return `
      <div style="margin-bottom: 6px; border: 1.5px solid #e9d5ff; border-radius: 6px; overflow: hidden; background-color: #fdf8ff; page-break-inside: avoid; break-inside: avoid;">
        <div style="font-weight: 800; font-size: 9.5pt; color: #5e327a; background-color: #f3e8ff; padding: 4px 10px; border-bottom: 1px solid #e9d5ff; font-family: 'Sarabun', sans-serif;">
          ${headerTitle}
        </div>
        <div style="padding: 3px 6px;">
          ${list.length === 0 ? `
            <div style="color: #94a3b8; font-style: italic; font-size: 8.5pt; font-family: 'Sarabun', sans-serif;">- ไม่มีรายการ -</div>
          ` : `
            <table style="width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0; padding: 0;">
              <tbody>
                ${rowsHTML}
              </tbody>
            </table>
          `}
        </div>
      </div>
    `;
  }).join('');
}
