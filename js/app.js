/**
 * Main Vue 3 Application Controller
 */

const { createApp, ref, reactive, computed, onMounted, watch, nextTick } = Vue;

const app = createApp({
  setup() {
    // Current User & Auth State (Persisted in localStorage)
    const getStoredUser = () => {
      try {
        const saved = localStorage.getItem("CURRENT_USER");
        if (saved) {
          const u = JSON.parse(saved);
          if (u && u.email) return u;
        }
      } catch (e) {}
      return {
        email: "amornrath.f@gmail.com",
        name: "Pui",
        role: "Admin",
        team: "ทุกทีม",
        authorize: "all"
      };
    };

    const currentUser = ref(getStoredUser());

    // System Datasets
    const rawAuditList = ref([]);
    const delayList = ref([]);
    const userList = ref([]);
    const masterLists = ref([]);
    const holidaysList = ref([]);
    const nonAuditDaysList = ref([]);
    const nonAuditDays70List = ref([]);

    // Main Filters — Default to 2570 as requested
    const selectedFiscalYears = ref(["2570"]);
    const yearButtonList = ["2568", "2569", "2570", "2571", "2572"];

    const toggleYearButton = (yr) => {
      if (yr === "ALL") {
        selectedFiscalYears.value = ["ALL"];
        return;
      }
      let current = Array.isArray(selectedFiscalYears.value) ? selectedFiscalYears.value.filter(y => y !== "ALL") : [];
      if (current.includes(yr)) {
        current = current.filter(y => y !== yr);
      } else {
        current.push(yr);
      }
      if (current.length === 0 || current.length === yearButtonList.length) {
        selectedFiscalYears.value = ["ALL"];
      } else {
        selectedFiscalYears.value = current.sort((a,b) => a.localeCompare(b));
      }
    };

    const isYearSelected = (yr) => {
      if (yr === "ALL") {
        return selectedFiscalYears.value.includes("ALL");
      }
      return selectedFiscalYears.value.includes("ALL") || selectedFiscalYears.value.includes(yr);
    };

    const selectedFiscalYear = computed({
      get: () => selectedFiscalYears.value.includes("ALL") ? "ALL" : (selectedFiscalYears.value[0] || "ALL"),
      set: (val) => {
        if (val === "ALL") selectedFiscalYears.value = ["ALL"];
        else if (Array.isArray(val)) selectedFiscalYears.value = val;
        else selectedFiscalYears.value = [val];
      }
    });

    const selectedYearDisplayLabel = computed(() => {
      const active = selectedFiscalYears.value;
      if (active.includes("ALL") || active.length === 0) return "ทุกปีงบประมาณ";
      if (active.length === 1) return `ปี พ.ศ. ${active[0]}`;
      return `ปี ${active.join(", ")}`;
    });

    const selectedTeam = ref("ALL");
    const selectedPhase = ref("ALL");
    const selectedCtsCycle = ref("ALL");
    const searchQuery = ref("");

    // Manager Modal Filters
    const editSearchQuery = ref("");
    const editSelectedYear = ref("ALL");
    const editSelectedTeam = ref("ALL");

    // Modals & Drawers Visibility
    const showAuditModal = ref(false);
    const showDelayModal = ref(false);
    const showApprovalDrawer = ref(false);
    const showLoginModal = ref(false);
    const showEditManagerModal = ref(false);
    const showConfigModal = ref(false);
    const showPdfModal = ref(false);

    const isSubmittingAuditForm = ref(false);

    // Global Non-blocking Toast Notification State
    const toast = reactive({
      show: false,
      message: "",
      type: "success",
      timeoutId: null
    });

    const showToast = (message, type = "success", duration = 3500) => {
      if (toast.timeoutId) clearTimeout(toast.timeoutId);
      toast.message = message;
      toast.type = type;
      toast.show = true;
      toast.timeoutId = setTimeout(() => {
        toast.show = false;
      }, duration);
    };

    const pdfExportForm = reactive({
      ctsMeetingNumber: "",
      executiveSummarySubtitle: "",
      projectSummarySubtitle: "",
      projectRemarks: {},
      pdfProjectList: [],
      includeStatusDetails: true,
      mergeReportedStatus: false,
      orientation: "landscape"
    });

    // Google Apps Script API Connection
    const apiUrlInput = ref(API.getApiUrl());
    const isApiConnected = computed(() => !!API.getApiUrl());

    // Form States
    const auditForm = ref(createInitialAuditFormState());
    const newDepartmentInput = ref("");
    const editingRowIndex = ref(null);

    const delayForm = ref({
      department: "",
      startDate: "",
      endDate: "",
      reason: "",
      supervisorName: ""
    });
    const isEditingDelay = ref(false);
    const editingDelayIndex = ref(null);

    const phaseStructure = PHASE_STRUCTURE;

    const applyDataToState = (data) => {
      if (!data) return;
      rawAuditList.value = data.mainAudit || [];
      delayList.value = data.delay || [];
      userList.value = data.users || [];
      masterLists.value = data.masterLists || [];
      holidaysList.value = data.holidays || [];
      nonAuditDaysList.value = data.nonAuditDays || [];
      nonAuditDays70List.value = data.nonAuditDays70 || [];

      // Sync current user with latest info from Users sheet
      if (userList.value.length > 0 && currentUser.value.email) {
        const matched = userList.value.find(u => (u.Email || "").toLowerCase().trim() === currentUser.value.email.toLowerCase().trim());
        if (matched) {
          currentUser.value = {
            email: matched.Email,
            name: matched.Name || matched.Email,
            role: matched.Role || "User",
            team: matched.Team || "ทุกทีม",
            authorize: matched.Authorize || "all"
          };
        }
      }
    };

    // Load initial data from Cache / API / Google Sheets
    const loadData = async (forceRefresh = false) => {
      try {
        // 1. Instant First Paint: Load cached data on startup immediately
        if (!forceRefresh && rawAuditList.value.length === 0) {
          const cached = API.getCachedData();
          if (cached) {
            console.log("⚡ Instant load: Populated dashboard from cache in ~5ms!");
            applyDataToState(cached);
          }
        }

        // 2. Fetch fresh live data from Google Sheets in parallel (~1.2s)
        console.log("🔄 loadData: Fetching live data...");
        const data = await API.fetchInitialData();
        if (data) {
          applyDataToState(data);
          console.log("✅ loadData: Live data loaded and synced successfully (", rawAuditList.value.length, "rows)");
        }
      } catch (err) {
        console.error("❌ Error loading data:", err);
      }
    };

    // Parsed Master_Lists schema
    const parsedMasterListsSchema = computed(() => {
      return parseMasterListsSchema(masterLists.value);
    });

    const teamOptions = computed(() => (parsedMasterListsSchema.value && parsedMasterListsSchema.value.teams) || ["1", "2", "3", "4"]);
    const teamList = computed(() => teamOptions.value);

    const ctsCycleOptions = computed(() => {
      const raw = (parsedMasterListsSchema.value && parsedMasterListsSchema.value.ctsCycles) || [];
      const set = new Set();
      raw.forEach(c => {
        const fmt = formatCtsCycle(c);
        if (fmt && fmt.match(/^\d+\/\d{4}$/)) set.add(fmt);
      });
      if (Array.isArray(rawAuditList.value)) {
        rawAuditList.value.forEach(row => {
          const rawCts = row["ครั้งที่ประชุม_คตส"] || row["รอบประชุม_คตส"] || row._col16;
          const fmt = formatCtsCycle(rawCts);
          if (fmt && fmt.match(/^\d+\/\d{4}$/)) set.add(fmt);
        });
      }
      const list = Array.from(set);
      if (list.length > 0) {
        return list.sort((a, b) => {
          const [ca, ya] = a.split('/').map(Number);
          const [cb, yb] = b.split('/').map(Number);
          return (ya || 0) !== (yb || 0) ? (ya || 0) - (yb || 0) : (ca || 0) - (cb || 0);
        });
      }
      return ["1/2569", "2/2569", "3/2569", "4/2569", "5/2569", "1/2570", "2/2570"];
    });
    const nonAuditReasonOptions = computed(() => (parsedMasterListsSchema.value && parsedMasterListsSchema.value.nonAuditTypes) || []);
    const fiscalYearOptions = computed(() => {
      const defaultYears = ["2568", "2569", "2570", "2571", "2572"];
      const set = new Set(defaultYears);
      const list = (parsedMasterListsSchema.value && parsedMasterListsSchema.value.years) || [];
      list.forEach(y => set.add(y));
      if (Array.isArray(rawAuditList.value)) {
        rawAuditList.value.forEach(row => {
          const yr = String(row["ปีงบประมาณ"] || row["ปี"] || row._col1 || "").trim();
          if (yr && yr.match(/^\d{4}$/)) {
            set.add(yr);
          }
        });
      }
      return Array.from(set).sort((a,b) => a.localeCompare(b));
    });

    // Combined departments by year from Master_Lists AND Main_Audit (ensuring all years like 2569, 2570 have complete dept and team lists)
    const combinedDepartmentsByYear = computed(() => {
      const result = {};
      const schema = parsedMasterListsSchema.value;
      if (schema && schema.departmentsByYear) {
        Object.keys(schema.departmentsByYear).forEach(yr => {
          result[yr] = [...schema.departmentsByYear[yr]];
        });
      }

      // Collect departments and their assigned teams from rawAuditList
      if (Array.isArray(rawAuditList.value)) {
        rawAuditList.value.forEach(row => {
          const dept = String(row["ส่วนงาน"] || row._col0 || "").trim();
          const yr = String(row["ปีงบประมาณ"] || row["ปี"] || row._col1 || "2569").trim();
          const team = String(row["ทีม"] || row._col2 || "1").replace(/^ทีม\s*/, "").trim() || "1";

          if (dept && yr) {
            if (!result[yr]) result[yr] = [];
            if (!result[yr].some(d => d.name === dept)) {
              result[yr].push({ name: dept, team: team, year: yr });
            }
          }
        });
      }

      // If a year has no departments, fallback to all unique departments across all years
      const allUniqueDepts = [];
      const seenDeptNames = new Set();
      Object.values(result).flat().forEach(d => {
        if (d && d.name && !seenDeptNames.has(d.name)) {
          seenDeptNames.add(d.name);
          allUniqueDepts.push({ name: d.name, team: d.team || "1", year: "" });
        }
      });

      // Ensure standard years (2568, 2569, 2570, 2571, 2572) have fallback depts if empty
      ["2568", "2569", "2570", "2571", "2572"].forEach(yr => {
        if (!result[yr] || result[yr].length === 0) {
          result[yr] = allUniqueDepts.map(d => ({ ...d, year: yr }));
        }
      });

      return result;
    });

    // Form department options dynamic per year and selected team
    const formDepartmentOptions = computed(() => {
      const selectedYear = auditForm.value['ปีงบประมาณ'] || "2570";
      const selectedTeam = String(auditForm.value['ทีม'] || "").replace(/^ทีม\s*/, "").trim();
      const currentDept = auditForm.value['ส่วนงาน'];
      const deptsByYear = combinedDepartmentsByYear.value;
      const deptsForYear = deptsByYear[selectedYear] || [];
      
      let filtered = deptsForYear;
      if (selectedTeam) {
        filtered = deptsForYear.filter(d => {
          const dTeam = String(d.team || "").replace(/^ทีม\s*/, "").trim();
          return dTeam === selectedTeam;
        });
      }

      const names = filtered.map(d => d.name);
      // If a department is already selected (e.g. edit mode or custom), ensure it stays in the list
      if (currentDept && currentDept !== '__NEW__' && !names.includes(currentDept)) {
        names.push(currentDept);
      }

      return names.sort((a,b) => a.localeCompare(b, 'th'));
    });

    const departmentOptions = computed(() => formDepartmentOptions.value);

    // Form Change Handlers
    const onTeamChange = () => {
      const selectedYear = auditForm.value['ปีงบประมาณ'] || "2570";
      const selectedTeam = String(auditForm.value['ทีม'] || "").replace(/^ทีม\s*/, "").trim();
      const currentDept = auditForm.value['ส่วนงาน'];

      if (currentDept && currentDept !== '__NEW__') {
        const deptsByYear = combinedDepartmentsByYear.value;
        const deptsForYear = deptsByYear[selectedYear] || [];
        const found = deptsForYear.find(d => d.name === currentDept);
        if (found && selectedTeam) {
          const dTeam = String(found.team || "").replace(/^ทีม\s*/, "").trim();
          if (dTeam !== selectedTeam) {
            auditForm.value['ส่วนงาน'] = "";
          }
        }
      }
    };

    const onFiscalYearChange = () => {
      onTeamChange();
    };

    const onDepartmentChange = () => {
      const selectedDept = auditForm.value['ส่วนงาน'];
      const selectedYear = auditForm.value['ปีงบประมาณ'] || "2570";
      const deptsByYear = combinedDepartmentsByYear.value;
      const deptsForYear = deptsByYear[selectedYear] || [];
      if (deptsForYear.length > 0 && selectedDept && selectedDept !== '__NEW__') {
        const found = deptsForYear.find(d => d.name === selectedDept);
        if (found && found.team && !auditForm.value['ทีม']) {
          auditForm.value['ทีม'] = found.team;
        }
      }
    };

    const supervisorOptions = computed(() => {
      return userList.value.filter(u => {
        const r = String(u.Role || "").toLowerCase();
        return r === "leader" || r === "admin" || r === "dean";
      }).map(u => ({
        name: u.Name || u.Email,
        email: u.Email
      }));
    });

    // Filtered Audit Data
    const dashboardResult = computed(() => {
      return processDashboardData(rawAuditList.value, holidaysList.value, nonAuditDaysList.value, delayList.value, nonAuditDays70List.value);
    });

    const filteredUnits = computed(() => {
      let list = dashboardResult.value.units;

      // Only restrict by team if user is a Leader with specific assigned team
      if (currentUser.value.role === "Leader") {
        const userTeam = String(currentUser.value.team).replace(/^ทีม\s*/, "").trim();
        const auth = String(currentUser.value.authorize).trim();
        if (auth !== "all" && userTeam) {
          list = list.filter(u => u.team === userTeam || auth.includes(u.team));
        }
      }

      const activeYears = selectedFiscalYears.value;
      if (!activeYears.includes("ALL") && activeYears.length > 0) {
        list = list.filter(u => {
          const uYr = String(u.fiscalYear || (u.raw ? (u.raw["ปีงบประมาณ"] || u.raw._col1) : "") || "").trim();
          return activeYears.includes(uYr);
        });
      }

      if (selectedTeam.value !== "ALL") {
        list = list.filter(u => u.team === selectedTeam.value || `ทีม ${u.team}` === selectedTeam.value);
      }

      if (selectedPhase.value !== "ALL") {
        if (selectedPhase.value === "COMPLETED") {
          list = list.filter(u => u.isCompleted);
        } else {
          list = list.filter(u => u.latestPhase === selectedPhase.value);
        }
      }

      if (selectedCtsCycle.value !== "ALL") {
        const targetCycle = formatCtsCycle(selectedCtsCycle.value);
        list = list.filter(u => {
          const uCycle = formatCtsCycle(u.ctsCycle || (u.raw ? (u.raw["ครั้งที่ประชุม_คตส"] || u.raw["รอบประชุม_คตส"] || u.raw._col16) : ""));
          return uCycle === targetCycle;
        });
      }

      if (searchQuery.value.trim() !== "") {
        const q = searchQuery.value.toLowerCase().trim();
        list = list.filter(u => u.name.toLowerCase().includes(q) || u.team.includes(q));
      }

      return list;
    });

    // Filtered Manager Modal Units
    const filteredManagerUnits = computed(() => {
      let list = rawAuditList.value;

      if (editSelectedYear.value !== "ALL") {
        list = list.filter(u => String(u["ปีงบประมาณ"]) === editSelectedYear.value);
      }

      if (editSelectedTeam.value !== "ALL") {
        list = list.filter(u => String(u["ทีม"]) === editSelectedTeam.value || `ทีม ${u["ทีม"]}` === editSelectedTeam.value);
      }

      if (editSearchQuery.value.trim() !== "") {
        const q = editSearchQuery.value.toLowerCase().trim();
        list = list.filter(u => String(u["ส่วนงาน"] || "").toLowerCase().includes(q));
      }

      return list;
    });

    // Unstarted Units logic filtered by selected fiscal year and team
    const unstartedUnitsList = computed(() => {
      const activeYears = selectedFiscalYears.value;
      const isAllYears = activeYears.includes("ALL") || activeYears.length === 0;
      const selectedTeamFilter = selectedTeam.value;
      const plannedMap = {};

      const schema = parsedMasterListsSchema.value;
      if (schema && schema.departmentsByYear) {
        if (!isAllYears) {
          activeYears.forEach(yr => {
            const list = schema.departmentsByYear[yr] || [];
            list.forEach(item => {
              const key = `${item.name}_${yr}`;
              if (item.name && !plannedMap[key]) {
                plannedMap[key] = { name: item.name, team: item.team || "1", year: yr };
              }
            });
          });
        } else {
          Object.entries(schema.departmentsByYear).forEach(([yr, list]) => {
            if (Array.isArray(list)) {
              list.forEach(item => {
                const key = `${item.name}_${yr}`;
                if (item.name && !plannedMap[key]) {
                  plannedMap[key] = { name: item.name, team: item.team || "1", year: yr };
                }
              });
            }
          });
        }
      }

      // Check recorded audit units in rawAuditList to exclude ones that have already started/been recorded with actual dates
      const recordedDeptsSet = new Set();
      rawAuditList.value.forEach(r => {
        const dept = String(r["ส่วนงาน"] || r._col0 || "").trim();
        const rYear = String(r["ปีงบประมาณ"] || r["ปี"] || r._col1 || "").trim();
        
        let hasAnyDate = false;
        for (let item of STATUS_PRIORITY_ORDER) {
          const v = getRowDateVal(r, item.sub, item.colIdx);
          if (v && v !== "-" && String(v).trim() !== "") {
            if (typeof isDateEffective === "function" && !isDateEffective(v)) {
              continue;
            }
            hasAnyDate = true;
            break;
          }
        }

        if (dept && hasAnyDate) {
          if (!isAllYears) {
            if (activeYears.includes(rYear)) {
              recordedDeptsSet.add(`${dept}_${rYear}`);
            }
          } else {
            recordedDeptsSet.add(`${dept}_${rYear}`);
            recordedDeptsSet.add(dept);
          }
        }
      });

      let result = [];
      Object.values(plannedMap).forEach(unit => {
        const checkKey = `${unit.name}_${unit.year}`;
        if (!recordedDeptsSet.has(checkKey) && (!isAllYears || !recordedDeptsSet.has(unit.name))) {
          result.push(unit);
        }
      });

      // Filter by Team if a specific team filter is selected
      if (selectedTeamFilter !== "ALL") {
        const cleanTeamFilter = selectedTeamFilter.replace(/^ทีม\s*/, "").trim();
        result = result.filter(u => u.team === cleanTeamFilter || `ทีม ${u.team}` === selectedTeamFilter);
      }

      return result;
    });

    const team1Unstarted = computed(() => unstartedUnitsList.value.filter(u => String(u.team || "").replace(/^ทีม\s*/, "").trim() === "1"));
    const team2Unstarted = computed(() => unstartedUnitsList.value.filter(u => String(u.team || "").replace(/^ทีม\s*/, "").trim() === "2"));
    const team3Unstarted = computed(() => unstartedUnitsList.value.filter(u => String(u.team || "").replace(/^ทีม\s*/, "").trim() === "3"));
    const team4Unstarted = computed(() => unstartedUnitsList.value.filter(u => !["1", "2", "3"].includes(String(u.team || "").replace(/^ทีม\s*/, "").trim())));

    // Total Planned Units for the selected year filter (from Master_Lists or recorded)
    const totalPlannedUnitsCount = computed(() => {
      const activeYears = selectedFiscalYears.value;
      const isAllYears = activeYears.includes("ALL") || activeYears.length === 0;
      const selectedTeamFilter = selectedTeam.value;
      const schema = parsedMasterListsSchema.value;
      let totalPlanned = 0;

      if (schema && schema.departmentsByYear) {
        if (!isAllYears) {
          activeYears.forEach(yr => {
            let list = schema.departmentsByYear[yr] || [];
            if (selectedTeamFilter !== "ALL") {
              const cleanTeam = selectedTeamFilter.replace(/^ทีม\s*/, "").trim();
              list = list.filter(item => item.team === cleanTeam || `ทีม ${item.team}` === selectedTeamFilter);
            }
            totalPlanned += list.length;
          });
        } else {
          Object.values(schema.departmentsByYear).forEach(list => {
            if (Array.isArray(list)) {
              let subList = list;
              if (selectedTeamFilter !== "ALL") {
                const cleanTeam = selectedTeamFilter.replace(/^ทีม\s*/, "").trim();
                subList = subList.filter(item => item.team === cleanTeam || `ทีม ${item.team}` === selectedTeamFilter);
              }
              totalPlanned += subList.length;
            }
          });
        }
      }

      const currentFilteredCount = filteredUnits.value.length;
      const unstartedCount = unstartedUnitsList.value.length;

      return Math.max(totalPlanned, currentFilteredCount + unstartedCount);
    });

    const completedUnitsCount = computed(() => {
      return filteredUnits.value.filter(u => u.isCompleted || u.latestSubCol === "วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์").length;
    });

    const overallCompletionRate = computed(() => {
      const total = totalPlannedUnitsCount.value;
      if (total <= 0) return 0;
      return Math.round((completedUnitsCount.value / total) * 100);
    });

    const hasActiveFilters = computed(() => {
      return !selectedFiscalYears.value.includes("ALL") ||
             selectedTeam.value !== "ALL" ||
             selectedPhase.value !== "ALL" ||
             selectedCtsCycle.value !== "ALL" ||
             searchQuery.value !== "";
    });

    const resetFilters = () => {
      selectedFiscalYear.value = "ALL";
      selectedTeam.value = "ALL";
      selectedPhase.value = "ALL";
      selectedCtsCycle.value = "ALL";
      searchQuery.value = "";
    };

    // Phase Status Groups for Section 1
    const getUnitsByStatus = (subCol) => {
      return filteredUnits.value.filter(u => u.latestSubCol === subCol);
    };

    const getPhaseCount = (phaseKey) => {
      const count = filteredUnits.value.filter(u => u.latestPhase === phaseKey).length;
      if (phaseKey === "1.1") {
        return count + unstartedUnitsList.value.length;
      }
      return count;
    };

    // Chart Stats with 5 Main Audit Statuses
    const phaseChartStats = computed(() => {
      const p1Count = filteredUnits.value.filter(u => u.latestPhase === "1.1").length + unstartedUnitsList.value.length;
      const p2AuditCount = filteredUnits.value.filter(u => u.latestPhase === "1.2" && (u.latestSubCol === "วันที่เริ่มตรวจสอบ" || (u.latestStatusTitle && u.latestStatusTitle.includes("ระหว่างการตรวจสอบ")))).length;
      const p2DraftCount = filteredUnits.value.filter(u => u.latestPhase === "1.2" && (u.latestSubCol === "วันที่สิ้นสุดการตรวจสอบ" || (u.latestStatusTitle && u.latestStatusTitle.includes("ระหว่างร่างรายงาน")))).length;
      const p3ReportCount = filteredUnits.value.filter(u => u.latestPhase === "1.3" || (u.latestPhase === "1.2" && u.latestSubCol === "วันที่ปิดตรวจ")).length;
      const p4ClarifyCount = filteredUnits.value.filter(u => u.latestPhase === "1.4").length;

      return [
        { key: "1.1", name: "ก่อนเข้าตรวจ (รวมยังไม่ดำเนินการ)", color: "#FA897B", count: p1Count },
        { key: "1.2-audit", name: "ระหว่างการตรวจสอบ", color: "#FFAC59", count: p2AuditCount },
        { key: "1.2-draft", name: "ระหว่างร่างรายงาน", color: "#FFDD94", count: p2DraftCount },
        { key: "1.3", name: "รายงานผลการตรวจสอบ", color: "#D0E6A5", count: p3ReportCount },
        { key: "1.4", name: "ชี้แจงผลการดำเนินงาน", color: "#86E3CE", count: p4ClarifyCount }
      ];
    });

    // Team Metrics for Section 3 & 4
    const teamMetrics = computed(() => {
      const teamsMap = {};

      filteredUnits.value.forEach(u => {
        const t = u.team || "ไม่ระบุ";
        if (!teamsMap[t]) {
          teamsMap[t] = { teamName: t, count: 0, sumAuditDays: 0, sumCtsDays: 0, ctsCount: 0 };
        }
        teamsMap[t].count++;
        teamsMap[t].sumAuditDays += u.actualAuditDays || 0;

        if (u.ctsDuration !== null) {
          teamsMap[t].sumCtsDays += u.ctsDuration;
          teamsMap[t].ctsCount++;
        }
      });

      return Object.values(teamsMap).map(t => ({
        teamName: t.teamName,
        count: t.count,
        avgAuditDays: t.count > 0 ? t.sumAuditDays / t.count : 0,
        avgCtsDays: t.ctsCount > 0 ? t.sumCtsDays / t.count : 0
      })).sort((a,b) => a.teamName.localeCompare(b.teamName));
    });

    // Accessible delay list by current user role, sorted: pending items first (Leader/Dean approval), then newest
    const accessibleDelayList = computed(() => {
      const list = filterDelayListByRole(delayList.value, currentUser.value);
      
      const getPriority = (item) => {
        const s = getDelayStatus(item);
        if (s.includes("รอพิจารณา")) return 1; // Pending leader consideration
        if (s.includes("รออนุมัติ")) return 2;  // Pending director approval
        if (s.includes("ตีกลับ")) return 3;    // Rejected / needs edit
        if (s.includes("ขอยกเลิก")) return 4;
        if (s === "อนุมัติแล้ว") return 5;     // Approved
        if (s === "ไม่อนุมัติ") return 6;     // Disapproved
        return 7;
      };

      return [...list].sort((a, b) => {
        const pA = getPriority(a);
        const pB = getPriority(b);
        if (pA !== pB) return pA - pB;
        const rowA = Number(a._rowIndex) || 0;
        const rowB = Number(b._rowIndex) || 0;
        return rowB - rowA;
      });
    });

    // Filter accessible delay requests by fiscal year in Drawer
    const selectedDelayDrawerYear = ref('ALL');
    
    const delayDrawerYearOptions = computed(() => {
      const yearsSet = new Set();
      accessibleDelayList.value.forEach(item => {
        const fields = getDelayFields(item);
        if (fields.fiscalYear) yearsSet.add(String(fields.fiscalYear).trim());
      });
      ["2568", "2569", "2570", "2571", "2572"].forEach(y => yearsSet.add(y));
      return Array.from(yearsSet).sort((a, b) => a.localeCompare(b));
    });

    const filteredAccessibleDelayList = computed(() => {
      const list = accessibleDelayList.value;
      if (selectedDelayDrawerYear.value === 'ALL') return list;
      return list.filter(item => {
        const fields = getDelayFields(item);
        return String(fields.fiscalYear).trim() === String(selectedDelayDrawerYear.value).trim();
      });
    });

    // Extension Request Summary Counts (Filtered by selected year in drawer)
    const pendingSupervisorCount = computed(() => {
      return filteredAccessibleDelayList.value.filter(item => getDelayFields(item).status.includes("รอพิจารณา")).length;
    });
    const pendingDirectorCount = computed(() => {
      return filteredAccessibleDelayList.value.filter(item => getDelayFields(item).status.includes("รออนุมัติ")).length;
    });

    // Helper to keep Flatpickr header year in Thai Buddhist Era (พ.ศ. = ค.ศ. + 543)
    const updateFlatpickrBEYear = (instance) => {
      if (!instance || !instance.currentYearElement) return;
      const yearElem = instance.currentYearElement;
      if (!yearElem._beHandlerAttached) {
        yearElem._beHandlerAttached = true;
        yearElem.addEventListener("change", (e) => {
          let val = parseInt(e.target.value);
          if (val > 2400) {
            instance.changeYear(val - 543);
            yearElem.value = val;
          }
        });
      }
      if (instance.currentYear < 2400) {
        yearElem.value = instance.currentYear + 543;
      }
    };

    // Robust Flatpickr initializer that triggers Vue v-model updates and formats Thai Buddhist Years
    const initFlatpickrDatepickers = () => {
      nextTick(() => {
        if (window.flatpickr) {
          flatpickr(".flatpickr-date", {
            dateFormat: "d/m/Y",
            allowInput: true,
            locale: "th",
            parseDate: (datestr) => {
              return typeof parseDate === "function" ? parseDate(datestr) : new Date(datestr);
            },
            formatDate: (date) => {
              const day = String(date.getDate()).padStart(2, '0');
              const month = String(date.getMonth() + 1).padStart(2, '0');
              const yearBE = date.getFullYear() + 543;
              return `${day}/${month}/${yearBE}`;
            },
            onReady: (selectedDates, dateStr, instance) => {
              updateFlatpickrBEYear(instance);
            },
            onOpen: (selectedDates, dateStr, instance) => {
              updateFlatpickrBEYear(instance);
            },
            onMonthChange: (selectedDates, dateStr, instance) => {
              updateFlatpickrBEYear(instance);
            },
            onYearChange: (selectedDates, dateStr, instance) => {
              updateFlatpickrBEYear(instance);
            },
            onValueUpdate: (selectedDates, dateStr, instance) => {
              updateFlatpickrBEYear(instance);
            },
            onChange: function(selectedDates, dateStr, instance) {
              if (instance && instance.input && selectedDates.length > 0) {
                const d = selectedDates[0];
                const day = String(d.getDate()).padStart(2, '0');
                const month = String(d.getMonth() + 1).padStart(2, '0');
                const yearBE = d.getFullYear() + 543;
                const beStr = `${day}/${month}/${yearBE}`;
                instance.input.value = beStr;
                instance.input.dispatchEvent(new Event("input", { bubbles: true }));
                instance.input.dispatchEvent(new Event("change", { bubbles: true }));
                updateFlatpickrBEYear(instance);
              }
            }
          });
        }
      });
    };

    // Dynamic Non_Audit_Days functions inside Audit Form (add to the TOP of the list)
    const addNonAuditDateRow = () => {
      if (!auditForm.value.nonAuditDays) {
        auditForm.value.nonAuditDays = [];
      }
      auditForm.value.nonAuditDays.unshift({
        date: "",
        reason: nonAuditReasonOptions.value[0] || "ติดประชุมมหาวิทยาลัย",
        details: ""
      });
      initFlatpickrDatepickers();
    };

    const removeNonAuditDateRow = (index) => {
      if (auditForm.value.nonAuditDays && auditForm.value.nonAuditDays.length > index) {
        auditForm.value.nonAuditDays.splice(index, 1);
      }
    };

    // Dynamic Non_Audit_Days 70 functions for Year 2570
    const addNonAudit70Row = () => {
      if (!auditForm.value.nonAuditDays70) {
        auditForm.value.nonAuditDays70 = [];
      }
      auditForm.value.nonAuditDays70.push({
        days: "",
        reason: ""
      });
    };

    const removeNonAudit70Row = (index) => {
      if (auditForm.value.nonAuditDays70 && auditForm.value.nonAuditDays70.length > index) {
        auditForm.value.nonAuditDays70.splice(index, 1);
      }
    };

    const totalNonAuditDays70 = computed(() => {
      if (!Array.isArray(auditForm.value.nonAuditDays70)) return 0;
      return auditForm.value.nonAuditDays70.reduce((acc, curr) => acc + (Number(curr.days) || 0), 0);
    });

    // Config Modal Actions
    const openConfigModal = () => {
      apiUrlInput.value = API.getApiUrl();
      showConfigModal.value = true;
    };

    const saveConfigUrl = async () => {
      if (!apiUrlInput.value.trim()) {
        alert("กรุณากรอก Web App URL");
        return;
      }
      API.setApiUrl(apiUrlInput.value);
      showConfigModal.value = false;
      await loadData();
      alert("เชื่อมต่อ Google Apps Script เรียบร้อยแล้ว!");
    };

    const clearConfigUrl = async () => {
      API.setApiUrl("");
      apiUrlInput.value = "";
      showConfigModal.value = false;
      await loadData();
      alert("ยกเลิกการเชื่อมต่อเรียบร้อยแล้ว");
    };

    // Helper for checking write response
    const handleApiResponse = (res) => {
      if (res && res.status === "need_config") {
        showToast("กรุณาเชื่อมต่อ Web App URL จาก Google Apps Script เพื่อบันทึกลง Google Sheet จริง", "warning", 5000);
        openConfigModal();
        return false;
      }
      if (res && res.status === "error") {
        showToast("เกิดข้อผิดพลาดในการบันทึก: " + res.message, "error", 6000);
        return false;
      }
      return true;
    };

    const addClarificationItem = () => {
      if (!Array.isArray(auditForm.value.clarifications)) {
        auditForm.value.clarifications = [];
      }
      auditForm.value.clarifications.push({
        "วันที่หน่วยรับตรวจชี้แจง": "",
        "วันที่เสนออธิการบดี_ชี้แจง": "",
        "วันที่แจ้งหน่วยรับตรวจ_ชี้แจง": ""
      });
      initFlatpickrDatepickers();
    };

    const removeClarificationItem = (index) => {
      if (Array.isArray(auditForm.value.clarifications) && auditForm.value.clarifications.length > 1) {
        auditForm.value.clarifications.splice(index, 1);
      }
    };

    const setNoRecommendations = () => {
      if (!auditForm.value.clarifications || auditForm.value.clarifications.length === 0) {
        auditForm.value.clarifications = [{}];
      }
      const c = auditForm.value.clarifications[0];
      if (c['วันที่หน่วยรับตรวจชี้แจง'] === 'ไม่มีข้อเสนอแนะ' && c['วันที่แจ้งหน่วยรับตรวจ_ชี้แจง'] === 'ไม่มีข้อเสนอแนะ') {
        c['วันที่หน่วยรับตรวจชี้แจง'] = '';
        c['วันที่เสนออธิการบดี_ชี้แจง'] = '';
        c['วันที่แจ้งหน่วยรับตรวจ_ชี้แจง'] = '';
      } else {
        c['วันที่หน่วยรับตรวจชี้แจง'] = 'ไม่มีข้อเสนอแนะ';
        c['วันที่เสนออธิการบดี_ชี้แจง'] = 'ไม่มีข้อเสนอแนะ';
        c['วันที่แจ้งหน่วยรับตรวจ_ชี้แจง'] = 'ไม่มีข้อเสนอแนะ';
      }
    };

    // Modal Actions
    const openAuditModal = (rowToEdit = null) => {
      if (currentUser.value.role === "User") {
        alert("⚠️ คุณอยู่ในสิทธิ์ผู้ตรวจสอบ (User - ดูข้อมูลได้อย่างเดียว)\nไม่สามารถเพิ่มหรือแก้ไขข้อมูลการตรวจสอบได้ กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่มีสิทธิ์แก้ไข");
        return;
      }

      if (rowToEdit) {
        editingRowIndex.value = rowToEdit._rowIndex;
        auditForm.value = populateAuditFormFromRow(rowToEdit, nonAuditDaysList.value, nonAuditDays70List.value);
      } else {
        editingRowIndex.value = null;
        auditForm.value = createInitialAuditFormState();
        onFiscalYearChange();
      }
      newDepartmentInput.value = "";
      showAuditModal.value = true;
      initFlatpickrDatepickers();
    };

    const submitAuditForm = async () => {
      if (currentUser.value.role === "User") {
        alert("⚠️ คุณไม่มีสิทธิ์บันทึกหรือแก้ไขข้อมูล");
        return;
      }

      if (!auditForm.value["ทีม"]) {
        alert("กรุณาเลือกทีมที่รับผิดชอบ");
        return;
      }

      let deptName = auditForm.value["ส่วนงาน"];
      if (deptName === "__NEW__") {
        if (!newDepartmentInput.value.trim()) {
          alert("กรุณากรอกชื่อส่วนงานใหม่");
          return;
        }
        deptName = newDepartmentInput.value.trim();
        auditForm.value["ส่วนงาน"] = deptName;
      }

      if (!deptName) {
        alert("กรุณาเลือกหรือกรอกส่วนงาน");
        return;
      }

      const selectedYr = String(auditForm.value["ปีงบประมาณ"] || "2570").trim();

      // Check duplicate when adding new record
      if (!editingRowIndex.value) {
        const isDuplicate = rawAuditList.value.some(r => 
          String(r["ส่วนงาน"] || r._col0 || "").trim().toLowerCase() === String(deptName).trim().toLowerCase() &&
          String(r["ปีงบประมาณ"] || r._col1 || "").trim() === selectedYr
        );
        if (isDuplicate) {
          alert(`⚠️ ส่วนงาน "${deptName}" มีข้อมูลการตรวจสอบในปีงบประมาณ ${selectedYr} อยู่แล้วในระบบ\n\nไม่อนุญาตให้เพิ่มแถวซ้ำ กรุณาใช้เมนู "จัดการและแก้ไขข้อมูล" เพื่อแก้ไขข้อมูลของส่วนงานนี้`);
          return;
        }
      }

      // Normalize date values to ISO format before posting
      const formDataToSend = { ...auditForm.value };
      Object.keys(formDataToSend).forEach(key => {
        if (key !== "nonAuditDays" && key !== "clarifications" && formDataToSend[key] && key.startsWith("วันที่")) {
          const d = parseDate(formDataToSend[key]);
          if (d) formDataToSend[key] = formatISODate(d);
        }
      });

      // Normalize clarifications array
      if (Array.isArray(auditForm.value.clarifications)) {
        const normClarifications = auditForm.value.clarifications.map(c => {
          const item = { ...c };
          Object.keys(item).forEach(k => {
            if (item[k] && k.startsWith("วันที่")) {
              if (String(item[k]).includes("ไม่มีข้อเสนอแนะ")) {
                item[k] = "ไม่มีข้อเสนอแนะ";
              } else {
                const d = parseDate(item[k]);
                if (d) item[k] = formatISODate(d);
              }
            }
          });
          return item;
        });

        formDataToSend.clarifications = normClarifications;
        const c0 = normClarifications[0] || {};
        const cLast = normClarifications[normClarifications.length - 1] || {};

        formDataToSend["วันที่หน่วยรับตรวจชี้แจง"] = c0["วันที่หน่วยรับตรวจชี้แจง"] || "";
        formDataToSend["วันที่เสนออธิการบดี_ชี้แจง"] = c0["วันที่เสนออธิการบดี_ชี้แจง"] || "";
        formDataToSend["วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์"] = cLast["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"] || c0["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"] || "";
        formDataToSend["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"] = cLast["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"] || c0["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"] || "";
      }

      // Normalize nonAuditDays70 array (unified method for all entries)
      const normalizedNonAuditDays70 = [];
      let sum70Days = 0;
      if (Array.isArray(auditForm.value.nonAuditDays70)) {
        auditForm.value.nonAuditDays70.forEach(entry => {
          const days = Number(entry.days) || 0;
          const reason = String(entry.reason || "").trim();
          if (days > 0 || reason) {
            normalizedNonAuditDays70.push({
              "ส่วนงาน": deptName,
              department: deptName,
              "จำนวนวัน": days,
              days: days,
              "เหตุผล": reason,
              reason: reason,
              "ปีงบประมาณ": formDataToSend["ปีงบประมาณ"] || "2570",
              fiscalYear: formDataToSend["ปีงบประมาณ"] || "2570"
            });
            sum70Days += days;
          }
        });
      }
      formDataToSend.nonAuditDays70 = normalizedNonAuditDays70;

      // Effective combined list for Non_Audit_Days 70
      const effectiveNonAudit70List = nonAuditDays70List.value
        .filter(item => {
          const ext = typeof extractNonAudit70Row === "function" ? extractNonAudit70Row(item) : item;
          return !isSameDepartment(ext.department || item["ส่วนงาน"], deptName);
        })
        .concat(normalizedNonAuditDays70);

      // Clean up department from old nonAuditDaysList so this department uses Non_Audit_Days 70
      const effectiveNonAuditList = nonAuditDaysList.value
        .filter(item => String(item["ส่วนงาน"] || item.department || "").trim().toLowerCase() !== deptName.trim().toLowerCase());

      // ═══════════════════════════════════════════════════════════
      // Calculate duration fields according to user specifications:
      // 1. ระยะเวลาตรวจสอบตามแผน (Col I): วันที่เริ่ม (G) -> วันที่สิ้นสุด (H) ลบ เสาร์-อาทิตย์, วันหยุด (Thai_Holidays)
      // 2. ระยะเวลาตรวจจริง (Col J): ผลลัพธ์ Col I - วันไม่เข้าตรวจ (Non_Audit_Days 70) + จำนวนวันที่ขอขยายเวลาที่ได้รับอนุมัติในชีท Delay (Col G)
      // 3. ระยะเวลาเสนอรายงาน อธิการบดี (Col M): วันที่ปิดตรวจ (K) -> วันที่เสนออธิการบดี (L)
      // 4. ระยะเวลาเสนอรายงาน คตส. (Col P): วันที่ปิดตรวจ (K) -> วันที่เสนอ คตส. (O)
      // ═══════════════════════════════════════════════════════════
      const auditStartDate = formDataToSend["วันที่เริ่มตรวจสอบ"];
      const auditEndDate = formDataToSend["วันที่สิ้นสุดการตรวจสอบ"];
      const auditCloseDate = formDataToSend["วันที่ปิดตรวจ"];
      const presidentReportDate = formDataToSend["วันที่เสนออธิการบดี_รายงาน"];
      const ctsReportDate = formDataToSend["วันที่เสนอ_คตส"];

      // 1. ระยะเวลาตรวจสอบตามแผน (Col I)
      let plannedDays = 0;
      if (auditStartDate && auditEndDate) {
        const plannedCalc = calculateActualAuditDays(
          auditStartDate, auditEndDate, deptName, 
          holidaysList.value, []
        );
        if (plannedCalc && plannedCalc.actualDays >= 0) {
          plannedDays = plannedCalc.actualDays;
          formDataToSend["ระยะเวลาตรวจสอบตามแผน"] = plannedDays;
          console.log(`📊 1. ระยะเวลาตรวจสอบตามแผน (Col I) = ${plannedDays} วัน (หักเสาร์-อาทิตย์: ${plannedCalc.weekendDays}, วันหยุด: ${plannedCalc.holidayDays})`);
        }
      }

      // 2. นับวันไม่เข้าตรวจจริงสำหรับส่วนงานนี้
      let nonAuditCount = sum70Days;
      console.log(`📊 2. วันที่ไม่ได้เข้าปฏิบัติงานจริง (Non_Audit_Days 70) = ${nonAuditCount} วัน`);

      // 3. ดึงจำนวนวันที่ขอขยายระยะเวลาที่ได้รับอนุมัติในชีท Delay (Col G) สำหรับส่วนงานนี้
      let approvedExtensionDays = 0;
      if (Array.isArray(delayList.value) && deptName) {
        delayList.value.forEach(item => {
          const itemDept = String(item.Department || item.department || item["ส่วนงาน"] || item._col3 || "").trim();
          const deanStatus = String(item.DeanStatus || item.status || item.Status || item._col11 || "").trim();
          const leaderStatus = String(item.LeaderStatus || item._col9 || item._col8 || "").trim();
          
          const isApproved = deanStatus.includes("อนุมัติ") || deanStatus.includes("อนุมัติแล้ว") || 
            ((deanStatus === "-" || !deanStatus) && (leaderStatus.includes("อนุมัติ") || leaderStatus.includes("ผ่านพิจารณา")));

          if (isSameDepartment(itemDept, deptName) && isApproved) {
            const days = parseInt(item["Total number of days"] || item.totalDays || item["จำนวนวันรวมที่ขอขยาย"] || item._col6 || 0) || 0;
            approvedExtensionDays += days;
          }
        });
      }

      // 4. ระยะเวลาตรวจจริง (Col J) = Col I + วันขอขยายเวลาที่อนุมัติ - วันไม่เข้าตรวจจริง
      if (auditStartDate && auditEndDate) {
        const totalActualDays = Math.max(plannedDays + approvedExtensionDays - nonAuditCount, 0);
        formDataToSend["ระยะเวลาตรวจจริง (วัน)"] = totalActualDays;
        formDataToSend["ระยะเวลาตรวจจริง"] = totalActualDays;
        formDataToSend["ระยะเวลาจริงในการตรวจสอบ"] = totalActualDays;
        formDataToSend["ระยะเวลาจริงในการตรวจสอบ (วัน)"] = totalActualDays;
        console.log(`📊 2. ระยะเวลาตรวจจริง (Col J) = Col I (${plannedDays}) + วันขอขยายเวลาที่อนุมัติ (${approvedExtensionDays}) - วันไม่เข้าตรวจ (${nonAuditCount}) = ${totalActualDays} วัน`);
      }

      // 3. ระยะเวลาเสนออธิการบดี (Col M): ปิดตรวจ (K) -> เสนออธิการบดี (L)
      if (auditCloseDate && presidentReportDate) {
        const durPresident = dateDiffInDays(auditCloseDate, presidentReportDate);
        if (durPresident !== null && durPresident >= 0) {
          formDataToSend["ระยะเวลาเสนออธิการบดี"] = durPresident;
          console.log(`📊 3. ระยะเวลาเสนอรายงาน อธิการบดี (Col M) = ${durPresident} วัน (ปิดตรวจ: ${auditCloseDate} -> เสนออธิการบดี: ${presidentReportDate})`);
        }
      }

      // 4. ระยะเวลาเสนอ คตส. (Col P): ปิดตรวจ (K) -> เสนอ คตส. (O)
      if (auditCloseDate && ctsReportDate) {
        const durCts = dateDiffInDays(auditCloseDate, ctsReportDate);
        if (durCts !== null && durCts >= 0) {
          formDataToSend["ระยะเวลาเสนอ_คตส"] = durCts;
          formDataToSend["ระยะเวลาเสนอ คตส."] = durCts;
          formDataToSend["ระยะเวลาเสนอคตส."] = durCts;
          formDataToSend["ระยะเวลาเสนอรายงานคตส."] = durCts;
          console.log(`📊 4. ระยะเวลาเสนอรายงาน คตส. (Col P) = ${durCts} วัน (ปิดตรวจ: ${auditCloseDate} -> เสนอ คตส.: ${ctsReportDate})`);
        }
      }

      // 5. คำนวณ ครบกำหนดชี้แจง 30 วัน (Col U) & 6. ระยะเวลาชี้แจง (Col V)
      const reportDateToUnit = formDataToSend["วันที่แจ้งหน่วยรับตรวจ_รายงาน"];
      const clarifyDateFromUnit = formDataToSend["วันที่หน่วยรับตรวจชี้แจง"];
      const isNoRec = String(clarifyDateFromUnit).includes("ไม่มีข้อเสนอแนะ") || 
                      String(formDataToSend["วันที่แจ้งหน่วยรับตรวจ_ชี้แจง"]).includes("ไม่มีข้อเสนอแนะ") ||
                      String(formDataToSend["วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์"]).includes("ไม่มีข้อเสนอแนะ");

      if (isNoRec) {
        formDataToSend["ครบกำหนดชี้แจง 30 วัน"] = "-";
        formDataToSend["ครบกำหนดชี้แจง_30วัน"] = "-";
        formDataToSend["ครบกำหนดชี้แจง"] = "-";
        formDataToSend["ระยะเวลาชี้แจง (วัน)"] = "ไม่มีข้อเสนอแนะ";
        formDataToSend["ระยะเวลาชี้แจง"] = "ไม่มีข้อเสนอแนะ";
        formDataToSend["ระยะเวลาได้รับชี้แจง"] = "ไม่มีข้อเสนอแนะ";
        formDataToSend["ระยะเวลาการชี้แจง"] = "ไม่มีข้อเสนอแนะ";
        console.log(`📊 5-6. สถานะ: ไม่มีข้อเสนอแนะ (เสร็จสิ้นกระบวนการ)`);
      } else {
        if (reportDateToUnit) {
          const pReportDate = parseDate(reportDateToUnit);
          if (pReportDate) {
            const dueDateObj = new Date(pReportDate.getTime() + 30 * 24 * 60 * 60 * 1000);
            const dueDateDMY = formatDateDMY(dueDateObj);
            formDataToSend["ครบกำหนดชี้แจง 30 วัน"] = dueDateDMY;
            formDataToSend["ครบกำหนดชี้แจง_30วัน"] = dueDateDMY;
            formDataToSend["ครบกำหนดชี้แจง"] = dueDateDMY;
            console.log(`📊 5. ครบกำหนดชี้แจง 30 วัน (Col U) = ${dueDateDMY} (แจ้งหน่วยตรวจ: ${reportDateToUnit} + 30 วัน)`);
          }
        } else {
          formDataToSend["ครบกำหนดชี้แจง 30 วัน"] = "";
          formDataToSend["ครบกำหนดชี้แจง_30วัน"] = "";
          formDataToSend["ครบกำหนดชี้แจง"] = "";
        }

        if (reportDateToUnit && clarifyDateFromUnit) {
          const durClarify = dateDiffInDays(reportDateToUnit, clarifyDateFromUnit);
          if (durClarify !== null && durClarify >= 0) {
            formDataToSend["ระยะเวลาชี้แจง (วัน)"] = durClarify;
            formDataToSend["ระยะเวลาชี้แจง"] = durClarify;
            formDataToSend["ระยะเวลาได้รับชี้แจง"] = durClarify;
            formDataToSend["ระยะเวลาการชี้แจง"] = durClarify;
            console.log(`📊 6. ระยะเวลาชี้แจง (Col V) = ${durClarify} วัน (แจ้งหน่วยตรวจ: ${reportDateToUnit} -> ชี้แจง: ${clarifyDateFromUnit})`);
          }
        }

        // 7. คำนวณ ระยะเวลาร่างรายงาน (Col W)
        // วันที่สิ้นสุดการตรวจสอบ (Col H) หรือ วัน End Date ในชีท Delay (Col F) วันหลังสุด -> วันที่ปิดตรวจ (Col K)
        const auditEndDateH = formDataToSend["วันที่สิ้นสุดการตรวจสอบ"];
        let approvedDelayEndDate = null;
        if (Array.isArray(delayList.value) && deptName) {
          delayList.value.forEach(item => {
            const itemDept = String(item.Department || item.department || item["ส่วนงาน"] || item._col3 || "").trim();
            const deanStatus = String(item.DeanStatus || item.status || item.Status || item._col11 || "").trim();
            const leaderStatus = String(item.LeaderStatus || item._col9 || item._col8 || "").trim();
            
            const isApproved = deanStatus.includes("อนุมัติ") || deanStatus.includes("อนุมัติแล้ว") || 
              ((deanStatus === "-" || !deanStatus) && (leaderStatus.includes("อนุมัติ") || leaderStatus.includes("ผ่านพิจารณา")));

            if (isSameDepartment(itemDept, deptName) && isApproved) {
              const endDate = item["End Date"] || item.endDate || item["วันที่สิ้นสุด"] || item._col5;
              if (endDate) {
                const pEnd = parseDate(endDate);
                if (pEnd) {
                  if (!approvedDelayEndDate || pEnd > approvedDelayEndDate) {
                    approvedDelayEndDate = pEnd;
                  }
                }
              }
            }
          });
        }

        let effectiveEnd = null;
        if (auditEndDateH) {
          const dH = parseDate(auditEndDateH);
          if (dH) effectiveEnd = dH;
        }
        if (approvedDelayEndDate) {
          if (!effectiveEnd || approvedDelayEndDate > effectiveEnd) {
            effectiveEnd = approvedDelayEndDate;
          }
        }

        if (effectiveEnd && auditCloseDate) {
          const dK = parseDate(auditCloseDate);
          if (dK) {
            const msPerDay = 1000 * 60 * 60 * 24;
            const durDraft = Math.round((dK.getTime() - effectiveEnd.getTime()) / msPerDay);
            if (durDraft >= 0) {
              formDataToSend["ระยะเวลาร่างรายงาน"] = durDraft;
              formDataToSend["ระยะเวลาร่างรายงาน (วัน)"] = durDraft;
              console.log(`📊 7. ระยะเวลาร่างรายงาน (Col W) = ${durDraft} วัน (วันสิ้นสุดหลังสุด: ${formatDateDMY(effectiveEnd)} -> ปิดตรวจ: ${auditCloseDate})`);
            }
          }
        }
      }

      isSubmittingAuditForm.value = true;
      try {
        let res;
        if (editingRowIndex.value) {
          res = await API.postAction("updateAuditEntry", { rowIndex: editingRowIndex.value, data: formDataToSend });
        } else {
          res = await API.postAction("saveAuditEntry", { data: formDataToSend });
        }

        if (!handleApiResponse(res)) return;

        // Update local lists for immediate calculation
        nonAuditDays70List.value = effectiveNonAudit70List;
        nonAuditDaysList.value = effectiveNonAuditList;

        showAuditModal.value = false;
        showToast(res.message || "บันทึกข้อมูลลง Google Sheet เรียบร้อยแล้ว", "success");
        await loadData(true);
      } catch (submitErr) {
        console.error("Error submitting audit form:", submitErr);
        showToast("เกิดข้อผิดพลาดในการบันทึก: " + submitErr.message, "error");
      } finally {
        isSubmittingAuditForm.value = false;
      }
    };

    // Delay Form Department Options filtered by selected fiscal year in delayForm
    const delayDepartmentOptions = computed(() => {
      const selectedYear = delayForm.value.fiscalYear || "2570";
      const deptsByYear = combinedDepartmentsByYear.value;
      const deptsForYear = deptsByYear[selectedYear] || [];
      if (deptsForYear.length > 0) {
        return deptsForYear.map(d => d.name).sort((a,b) => a.localeCompare(b, 'th'));
      }
      return formDepartmentOptions.value;
    });

    const onDelayFiscalYearChange = () => {
      const available = delayDepartmentOptions.value;
      if (available.length > 0) {
        delayForm.value.department = available[0];
      } else {
        delayForm.value.department = "";
      }
    };

    const openDelayModal = () => {
      isEditingDelay.value = false;
      editingDelayIndex.value = null;
      const currentYr = selectedFiscalYears.value.find(y => y !== "ALL") || "2570";
      delayForm.value = {
        fiscalYear: currentYr,
        department: "",
        startDate: "",
        endDate: "",
        reason: "",
        supervisorName: supervisorOptions.value[0] ? supervisorOptions.value[0].name : ""
      };
      onDelayFiscalYearChange();
      showDelayModal.value = true;
    };

    // Real-time calculation of requested extension days for Delay modal
    const calculatedDelayDays = computed(() => {
      if (!delayForm.value.startDate || !delayForm.value.endDate || !delayForm.value.department) return 0;
      const calc = calculateActualAuditDays(
        delayForm.value.startDate, 
        delayForm.value.endDate, 
        delayForm.value.department, 
        holidaysList.value, 
        nonAuditDaysList.value
      );
      return calc ? (calc.actualDays || 0) : 0;
    });

    const submitDelayForm = async () => {
      // คำนวณจำนวนวันที่ขอขยายเวลา: เริ่มขอขยาย (E) -> สิ้นสุดขอขยาย (F)
      // ลบ เสาร์-อาทิตย์, วันหยุด (Thai_Holidays), วันไม่ตรวจ (Non_Audit_Days)
      const extensionCalc = calculateActualAuditDays(
        delayForm.value.startDate, 
        delayForm.value.endDate, 
        delayForm.value.department, 
        holidaysList.value, 
        nonAuditDaysList.value
      );
      const totalDays = (extensionCalc && extensionCalc.actualDays !== undefined) ? extensionCalc.actualDays : 0;

      const payload = {
        requestorName: currentUser.value.name,
        requestorEmail: currentUser.value.email,
        department: delayForm.value.department,
        startDate: delayForm.value.startDate,
        endDate: delayForm.value.endDate,
        totalDays: totalDays,
        "Total number of days": totalDays,
        "จำนวนวันรวมที่ขอขยาย": totalDays,
        reason: delayForm.value.reason,
        supervisorName: delayForm.value.supervisorName
      };

      console.log(`⏱️ คำนวณจำนวนวันที่ขอขยายเวลา (ชีท Delay Col G) = ${totalDays} วัน (เริ่ม: ${delayForm.value.startDate} -> สิ้นสุด: ${delayForm.value.endDate}, หักเสาร์-อาทิตย์: ${extensionCalc.weekendDays}, วันหยุด: ${extensionCalc.holidayDays}, วันไม่ตรวจ: ${extensionCalc.nonAuditDays})`);

      // Always append as new row for starting new/resubmitted request process per specs
      const res = await API.postAction("submitExtension", { data: payload });

      if (!handleApiResponse(res)) return;

      showDelayModal.value = false;
      showToast(res.message || "เสนอขอขยายเวลาเรียบร้อยแล้ว", "success");
      await loadData(true);
    };

    const exportPdfReportAction = () => {
      pdfExportForm.ctsMeetingNumber = (selectedCtsCycle.value && selectedCtsCycle.value !== "ALL") ? selectedCtsCycle.value : "";
      pdfExportForm.includeStatusDetails = true;
      pdfExportForm.mergeReportedStatus = false;

      const schemaYears = (parsedMasterListsSchema.value && parsedMasterListsSchema.value.years && parsedMasterListsSchema.value.years.length > 0)
        ? [...parsedMasterListsSchema.value.years].sort((a, b) => a.localeCompare(b))
        : ["2569", "2570"];
      const activeYearsList = (selectedFiscalYears.value && !selectedFiscalYears.value.includes("ALL") && selectedFiscalYears.value.length > 0)
        ? [...selectedFiscalYears.value].sort((a, b) => a.localeCompare(b))
        : schemaYears;
      const activeYr = activeYearsList[0] || "2570";
      const isMulti = activeYearsList.length > 1;

      let countRegular = 0;
      let countSpecial = 0;
      const projectItems = [];
      const projectYearsWithItems = [];
      const todayRef = new Date();
      todayRef.setHours(0, 0, 0, 0);

      const getRawRowForDept = (deptName, yr) => {
        if (!Array.isArray(rawAuditList.value)) return null;
        return rawAuditList.value.find(r => {
          const rYr = String(r["ปีงบประมาณ"] || r["ปี"] || r._col1 || "").trim();
          const rDept = String(r["ส่วนงาน"] || r._col0 || "").trim();
          return rYr === String(yr) && (typeof isSameDepartment === "function" ? isSameDepartment(rDept, deptName) : rDept.toLowerCase() === String(deptName).trim().toLowerCase());
        }) || null;
      };

      const checkProjectSimpleStatus = (rawRow) => {
        if (!rawRow) return { key: "unstarted", label: "ยังไม่ได้ตรวจสอบ" };
        const dateG = getRowDateVal(rawRow, "วันที่เริ่มตรวจสอบ", 6);
        const dateL = getRowDateVal(rawRow, "วันที่เสนออธิการบดี_รายงาน", 11);
        const dateN = getRowDateVal(rawRow, "วันที่แจ้งหน่วยรับตรวจ_รายงาน", 13);
        const dateO = getRowDateVal(rawRow, "วันที่เสนอ_คตส", 14);
        const dateR = getRowDateVal(rawRow, "วันที่หน่วยรับตรวจชี้แจง", 17);
        const dateS = getRowDateVal(rawRow, "วันที่เสนออธิการบดี_ชี้แจง", 18);
        const dateT = getRowDateVal(rawRow, "วันที่แจ้งหน่วยรับตรวจ_เสร็จสมบูรณ์", 19);
        const hasNoRec = [dateR, dateS, dateT].some(v => v && String(v).includes("ไม่มีข้อเสนอแนะ"));

        if (hasNoRec || isDateEffective(dateL, todayRef) || isDateEffective(dateN, todayRef) || isDateEffective(dateO, todayRef) || isDateEffective(dateR, todayRef) || isDateEffective(dateS, todayRef) || isDateEffective(dateT, todayRef)) {
          return { key: "completed", label: "ตรวจสอบแล้วเสร็จ" };
        }
        if (isDateEffective(dateG, todayRef)) {
          return { key: "in_progress", label: "อยู่ระหว่างการตรวจสอบ" };
        }
        return { key: "unstarted", label: "ยังไม่ได้ตรวจสอบ" };
      };

      try {
        activeYearsList.forEach(yr => {
          const depts = (parsedMasterListsSchema.value && parsedMasterListsSchema.value.departmentsByYear && parsedMasterListsSchema.value.departmentsByYear[yr]) || [];
          let yrProjects = 0;
          depts.forEach(d => {
            if (d.isProject) {
              countSpecial++;
              yrProjects++;
              const rawRow = getRawRowForDept(d.name, yr);
              const st = checkProjectSimpleStatus(rawRow);
              projectItems.push({
                key: `${yr}__${d.name}`,
                name: d.name,
                year: yr,
                team: d.team,
                statusKey: st.key,
                statusLabel: st.label
              });
            } else {
              countRegular++;
            }
          });
          if (yrProjects > 0) projectYearsWithItems.push(yr);
        });
      } catch (e) {
        console.warn("Could not calculate dynamic unit counts", e);
      }

      if (countRegular === 0 && countSpecial === 0) {
        countRegular = 42;
        countSpecial = 13;
      }

      pdfExportForm.executiveSummarySubtitle = isMulti
        ? `หน่วยรับตรวจตามแผนประจำปี ${activeYearsList.join(' - ')} จำนวนรวม ${countRegular} ส่วนงาน`
        : `หน่วยรับตรวจตามแผนประจำปี ${activeYr} จำนวน ${countRegular} ส่วนงาน`;

      const projYrText = projectYearsWithItems.length > 0 ? projectYearsWithItems.join(' - ') : activeYr;
      pdfExportForm.projectSummarySubtitle = `งานตรวจสอบอื่น ประจำปีงบประมาณ พ.ศ. ${projYrText} จำนวน ${countSpecial} โครงการ`;

      // Load saved project remarks from localStorage and initialize keys
      let savedRemarks = {};
      try {
        const stored = localStorage.getItem(`PDF_PROJECT_REMARKS_${projYrText}`);
        if (stored) savedRemarks = JSON.parse(stored) || {};
      } catch (e) {}

      const nextRemarks = {};
      projectItems.forEach(p => {
        nextRemarks[p.name] = savedRemarks[p.name] !== undefined
          ? savedRemarks[p.name]
          : (pdfExportForm.projectRemarks && pdfExportForm.projectRemarks[p.name] ? pdfExportForm.projectRemarks[p.name] : "");
      });
      pdfExportForm.projectRemarks = nextRemarks;
      pdfExportForm.pdfProjectList = projectItems;

      showPdfModal.value = true;
      nextTick(() => {
        if (window.lucide) lucide.createIcons();
      });
    };

    const clearPdfProjectRemarks = () => {
      if (!pdfExportForm.projectRemarks) return;
      Object.keys(pdfExportForm.projectRemarks).forEach(k => {
        pdfExportForm.projectRemarks[k] = "";
      });
    };

    const confirmGeneratePdf = () => {
      // Persist remarks in localStorage so user doesn't lose them across re-exports
      try {
        const projYears = [...new Set((pdfExportForm.pdfProjectList || []).map(p => p.year))];
        if (projYears.length > 0) {
          localStorage.setItem(`PDF_PROJECT_REMARKS_${projYears.join(' - ')}`, JSON.stringify(pdfExportForm.projectRemarks || {}));
        }
      } catch (e) {}

      showPdfModal.value = false;
      generatePdfReport({
        masterLists: masterLists.value,
        rawAuditList: rawAuditList.value,
        delayList: delayList.value,
        parsedSchema: parsedMasterListsSchema.value,
        filteredUnits: filteredUnits.value,
        unstartedUnitsList: unstartedUnitsList.value,
        selectedFiscalYears: selectedFiscalYears.value,
        selectedFiscalYear: selectedFiscalYear.value,
        selectedTeam: selectedTeam.value,
        selectedPhase: selectedPhase.value,
        ctsMeetingNumber: pdfExportForm.ctsMeetingNumber.trim(),
        executiveSummarySubtitle: (pdfExportForm.executiveSummarySubtitle || "").trim(),
        projectSummarySubtitle: (pdfExportForm.projectSummarySubtitle || "").trim(),
        projectRemarks: { ...(pdfExportForm.projectRemarks || {}) },
        includeStatusDetails: pdfExportForm.includeStatusDetails,
        mergeReportedStatus: !!pdfExportForm.mergeReportedStatus,
        orientation: pdfExportForm.orientation || "landscape",
        totalPlannedUnitsCount: totalPlannedUnitsCount.value,
        completedUnitsCount: completedUnitsCount.value,
        overallCompletionRate: overallCompletionRate.value
      });
    };

    const editAndResubmitDelay = (item) => {
      isEditingDelay.value = true;
      editingDelayIndex.value = item._rowIndex;
      delayForm.value = {
        department: item.Department || item.department || "",
        startDate: formatISODate(item["Start Date"] || item.startDate),
        endDate: formatISODate(item["End Date"] || item.endDate),
        reason: item.Reason || item.reason || "",
        supervisorName: item["Supervisor Name"] || item.supervisorName || ""
      };
      showApprovalDrawer.value = false;
      showDelayModal.value = true;
    };

    const cancelDelayRequest = async (rowIndex) => {
      if (confirm("คุณต้องการยกเลิกคำขอขยายเวลานี้ใช่หรือไม่?")) {
        const res = await API.postAction("cancelExtension", { id: rowIndex, userEmail: currentUser.value.email });
        if (!handleApiResponse(res)) return;
        await loadData();
      }
    };

    const processApproval = async (rowIndex, actionStatus) => {
      let approvedDays = "";
      const item = delayList.value.find(d => d._rowIndex === rowIndex);
      
      if (actionStatus === "approved" && (currentUser.value.role === "Dean" || currentUser.value.role === "Admin")) {
        if (item) {
          const fields = getDelayFields(item);
          const sDate = fields.startDate || item["Start Date"] || item.startDate || item._col4 || item.col_4;
          const eDate = fields.endDate || item["End Date"] || item.endDate || item._col5 || item.col_5;
          const dept = fields.department;
          
          const calc = calculateActualAuditDays(
            sDate,
            eDate,
            dept,
            holidaysList.value,
            nonAuditDaysList.value
          );
          approvedDays = (calc && calc.actualDays !== undefined) ? calc.actualDays : 0;
          console.log(`⏱️ ผอ. อนุมัติคำขอแถวที่ ${rowIndex} (${dept}) -> คำนวณบันทึกลง Col G = ${approvedDays} วัน (เริ่ม: ${sDate} -> สิ้นสุด: ${eDate})`);
        }
      }

      const res = await API.postAction("processApproval", {
        id: rowIndex,
        status: actionStatus,
        comment: "",
        approvedDays: approvedDays,
        userEmail: currentUser.value.email,
        userRole: currentUser.value.role
      });
      if (!handleApiResponse(res)) return;
      showToast(res.message || "ดำเนินการเรียบร้อยแล้ว", "success");
      await loadData(true);
    };

    const promptReject = async (rowIndex) => {
      const reason = prompt("กรุณาระบุเหตุผลการตีกลับ / ไม่อนุมัติ:");
      if (reason !== null) {
        const res = await API.postAction("processApproval", {
          id: rowIndex,
          status: "rejected",
          comment: reason,
          approvedDays: "",
          userEmail: currentUser.value.email,
          userRole: currentUser.value.role
        });
        if (!handleApiResponse(res)) return;
        showToast(res.message || "ดำเนินการตีกลับเรียบร้อยแล้ว", "success");
        await loadData(true);
      }
    };

    const openApprovalDrawer = () => {
      showApprovalDrawer.value = true;
    };

    const openEditManagerModal = () => {
      if (currentUser.value.role === "User") {
        alert("⚠️ คุณอยู่ในสิทธิ์ผู้ตรวจสอบ (User - ดูข้อมูลได้อย่างเดียว)\nไม่สามารถจัดการหรือแก้ไขข้อมูลได้ กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่มีสิทธิ์แก้ไข");
        return;
      }
      editSearchQuery.value = "";
      editSelectedYear.value = "ALL";
      editSelectedTeam.value = "ALL";
      showEditManagerModal.value = true;
    };

    const deleteAuditRow = async (rowIndex, deptName) => {
      if (currentUser.value.role === "User") {
        alert("⚠️ คุณไม่มีสิทธิ์ลบข้อมูล");
        return;
      }
      if (!confirm(`คุณแน่ใจหรือไม่ว่าต้องการลบรายการของ "${deptName}" ออกจากระบบ?`)) {
        return;
      }
      const res = await API.postAction("deleteAuditEntry", { rowIndex: rowIndex });
      if (!handleApiResponse(res)) return;
      showToast("ลบรายการออกจาก Google Sheet เรียบร้อยแล้ว", "success");
      await loadData(true);
    };

    const GOOGLE_CLIENT_ID = "1032937309757-qdbtdlmrin42ah85cedoadj1l0td73ls.apps.googleusercontent.com";
    const googleLoginError = ref("");

    const parseJwt = (token) => {
      try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(atob(base64).split('').map(function(c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join(''));
        return JSON.parse(jsonPayload);
      } catch (e) {
        return null;
      }
    };

    const handleGoogleCallback = (response) => {
      googleLoginError.value = "";
      if (!response || !response.credential) {
        googleLoginError.value = "ไม่ได้รับข้อมูลยืนยันตัวตนจาก Google";
        return;
      }

      const payload = parseJwt(response.credential);
      if (!payload || !payload.email) {
        googleLoginError.value = "ไม่สามารถอ่านอีเมลจากบัญชี Google ได้";
        return;
      }

      const googleEmail = payload.email.toLowerCase().trim();
      const googleName = payload.name || payload.email;
      console.log("🔐 Google Sign-In verified:", googleEmail, googleName);

      // Match against userList
      const matched = userList.value.find(u => (u.Email || "").toLowerCase().trim() === googleEmail);
      if (matched) {
        currentUser.value = {
          email: matched.Email,
          name: matched.Name || googleName,
          role: matched.Role || "User",
          team: matched.Team || "ทุกทีม",
          authorize: matched.Authorize || "all"
        };
        try {
          localStorage.setItem("CURRENT_USER", JSON.stringify(currentUser.value));
        } catch (e) {}
        showLoginModal.value = false;
        alert(`เข้าสู่ระบบด้วย Google สำเร็จ!\nชื่อ: ${currentUser.value.name}\nสิทธิ์: ${currentUser.value.role}`);
      } else {
        googleLoginError.value = `อีเมล ${googleEmail} ไม่มีสิทธิ์เข้าใช้งานระบบตามที่ระบุในชีท Users กรุณาติดต่อผู้ดูแลระบบเพื่อเพิ่มอีเมลลงในชีท Users`;
      }
    };

    const renderGoogleBtn = () => {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        try {
          google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: handleGoogleCallback,
            auto_select: false
          });
          const btnEl = document.getElementById("googleSignInBtn");
          if (btnEl) {
            btnEl.innerHTML = "";
            google.accounts.id.renderButton(btnEl, {
              theme: "outline",
              size: "large",
              text: "signin_with",
              shape: "pill",
              locale: "th"
            });
          }
        } catch (e) {
          console.warn("Google Sign-In init error:", e);
        }
      }
    };

    const openLoginModal = () => {
      googleLoginError.value = "";
      showLoginModal.value = true;
      nextTick(() => {
        renderGoogleBtn();
      });
    };

    watch(showLoginModal, (val) => {
      if (val) {
        nextTick(() => {
          renderGoogleBtn();
        });
      }
    });

    const selectUser = (u) => {
      currentUser.value = {
        email: u.Email,
        name: u.Name || u.Email,
        role: u.Role || "User",
        team: u.Team || "",
        authorize: u.Authorize || ""
      };
      try {
        localStorage.setItem("CURRENT_USER", JSON.stringify(currentUser.value));
        console.log("👤 Switched user to:", currentUser.value.name, `(${currentUser.value.role})`);
      } catch (e) {}
      showLoginModal.value = false;
    };

    const allAuditUnits = computed(() => rawAuditList.value);

    const calculateExtensionDays = (item) => {
      const startDate = item['Start Date'] || item.startDate;
      const endDate = item['End Date'] || item.endDate;
      if (!startDate || !endDate) return null;
      
      const dept = getDelayFields(item).department;
      const result = calculateActualAuditDays(startDate, endDate, dept, holidaysList.value, nonAuditDaysList.value);
      return result;
    };

    const warningDeptsList = computed(() => {
      const units = dashboardResult.value.units || [];
      // Only show departments where audit is closed (Col K/10) BUT NOT YET submitted to CTS (Col O/14 วันที่เสนอ_คตส is empty), and elapsed >= 50 days
      return units.filter(u => {
        const raw = u.raw || {};
        const dateN = raw["วันที่เสนอ_คตส"] || raw["วันที่เสนอ คตส."] || raw._col14 || "";
        const hasDateN = dateN && String(dateN).trim() !== "" && dateN !== "-";
        
        // Exclude departments that have already been submitted to CTS
        if (hasDateN) return false;
        
        const dateJ = raw["วันที่ปิดตรวจ"] || raw._col10 || "";
        if (!dateJ || String(dateJ).trim() === "" || dateJ === "-") return false;
        
        const daysSinceClose = dateDiffInDays(dateJ, new Date());
        return daysSinceClose !== null && daysSinceClose >= 50;
      }).map(u => {
        const dateJ = (u.raw && (u.raw["วันที่ปิดตรวจ"] || u.raw._col10)) || "";
        const daysSinceClose = dateDiffInDays(dateJ, new Date()) || 50;
        return {
          name: u.name,
          team: u.team,
          daysSinceClose: daysSinceClose
        };
      });
    });

    const clarifyWarningDeptsList = computed(() => {
      const units = dashboardResult.value.units || [];
      return units.filter(u => u.isClarifyWarning || u.isClarifyOverdue).map(u => ({
        name: u.name,
        team: u.team,
        clarifyDueDate: u.clarifyDueDate,
        daysSinceReport: u.daysSinceReport,
        isClarifyOverdue: u.isClarifyOverdue,
        isClarifyWarning: u.isClarifyWarning
      }));
    });

    // Watchers to trigger Chart re-render
    watch(phaseChartStats, (newStats) => {
      nextTick(() => {
        renderPhaseChart("phaseStatusChart", newStats);
      });
    }, { deep: true, immediate: true });

    onMounted(async () => {
      await loadData();
      nextTick(() => {
        if (window.lucide) lucide.createIcons();
        renderPhaseChart("phaseStatusChart", phaseChartStats.value);
      });
    });

    watch([filteredUnits, showApprovalDrawer, showAuditModal, showDelayModal, showConfigModal, showEditManagerModal, showPdfModal], () => {
      nextTick(() => {
        if (window.lucide) lucide.createIcons();
      });
    });

    return {
      currentUser,
      rawAuditList,
      delayList,
      userList,
      masterLists,
      departmentOptions,
      teamOptions,
      teamList,
      nonAuditReasonOptions,
      ctsCycleOptions,
      addClarificationItem,
      removeClarificationItem,
      setNoRecommendations,
      supervisorOptions,
      selectedFiscalYear,
      selectedFiscalYears,
      yearButtonList,
      toggleYearButton,
      isYearSelected,
      selectedYearDisplayLabel,
      selectedTeam,
      selectedPhase,
      selectedCtsCycle,
      searchQuery,
      editSearchQuery,
      editSelectedYear,
      editSelectedTeam,
      filteredUnits,
      filteredManagerUnits,
      allAuditUnits,
      overallCompletionRate,
      completedUnitsCount,
      totalPlannedUnitsCount,
      hasActiveFilters,
      resetFilters,
      phaseStructure,
      getUnitsByStatus,
      getPhaseCount,
      phaseChartStats,
      teamMetrics,
      pendingSupervisorCount,
      pendingDirectorCount,
      accessibleDelayList,
      showAuditModal,
      showDelayModal,
      showApprovalDrawer,
      showLoginModal,
      showEditManagerModal,
      showConfigModal,
      showPdfModal,
      pdfExportForm,
      confirmGeneratePdf,
      clearPdfProjectRemarks,
      apiUrlInput,
      isApiConnected,
      openConfigModal,
      saveConfigUrl,
      clearConfigUrl,
      auditForm,
      newDepartmentInput,
      editingRowIndex,
      delayForm,
      calculatedDelayDays,
      googleLoginError,
      isEditingDelay,
      addNonAuditDateRow,
      removeNonAuditDateRow,
      addNonAudit70Row,
      removeNonAudit70Row,
      totalNonAuditDays70,
      nonAuditDays70List,
      openAuditModal,
      submitAuditForm,
      openDelayModal,
      submitDelayForm,
      editAndResubmitDelay,
      cancelDelayRequest,
      processApproval,
      promptReject,
      openApprovalDrawer,
      openEditManagerModal,
      deleteAuditRow,
      openLoginModal,
      selectUser,
      dateDiffInDays,
      calculateExtensionDays,
      warningDeptsList,
      clarifyWarningDeptsList,
      unstartedUnitsList,
      team1Unstarted,
      team2Unstarted,
      team3Unstarted,
      team4Unstarted,
      fiscalYearOptions,
      formDepartmentOptions,
      delayDepartmentOptions,
      onFiscalYearChange,
      onTeamChange,
      onDelayFiscalYearChange,
      onDepartmentChange,
      exportPdfReportAction,
      formatDateDMY,
      getDelayFields,
      selectedDelayDrawerYear,
      delayDrawerYearOptions,
      filteredAccessibleDelayList,
      isSubmittingAuditForm,
      toast,
      showToast
    };
  }
});

app.mount('#app');
