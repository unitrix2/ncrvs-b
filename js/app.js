// NCRVS Frontend Application (Phase 1 + Phase 2: Dynamic Registration, User Types & Field Control)
const API_BASE = location.hash === "#print-studio" ? null : "https://ncrvs-b-readonly.clickworld.workers.dev";
const TOKEN_KEY = "ncrvs_b_reader_session";
const readerKeyName = "ncrvs_b_reader_key";
if (location.hash.startsWith("#reader=")) {
  sessionStorage.setItem(readerKeyName, location.hash.slice(8));
  history.replaceState(null, "", location.pathname + location.search);
}

const $ = (id) => document.getElementById(id);

const state = {
  user: null,
  roles: [],
  firms: [],
  activeRegRole: "GUARD",
  activeBuilderRole: "GUARD",
  fieldsByRole: {},
  users: []
};

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseAsDate(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return new Date(s.replace(" ", "T") + "Z");
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function getISTParts(raw = new Date()) {
  const d = parseAsDate(raw) || new Date();
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
  const map = {};
  fmt.formatToParts(d).forEach((p) => { map[p.type] = p.value; });
  return {
    date: `${map.day}-${map.month}-${map.year}`,
    time24: `${map.hour}:${map.minute}:${map.second}`,
    timeFile: `${map.hour}-${map.minute}-${map.second}`
  };
}

function formatIST(raw) {
  const d = parseAsDate(raw);
  if (!d) return raw ? String(raw) : "—";
  const p = getISTParts(d);
  return `${p.date}, ${p.time24}`;
}

function showToast(message, type = "success") {
  const el = $("toast");
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    el.className = "toast";
  }, 3400);
}

function setAuthMode(mode) {
  const card = $("auth-card");
  card.setAttribute("data-mode", mode);
  $("mob-tab-signin").classList.toggle("active", mode === "signin");
  $("mob-tab-signup").classList.toggle("active", mode === "signup");
  $("signin-error").classList.add("hidden");
  $("signup-error").classList.add("hidden");
}

function togglePassword(inputId, btn) {
  const input = $(inputId);
  const isPass = input.type === "password";
  input.type = isPass ? "text" : "password";
  btn.querySelector(".eye-open").classList.toggle("hidden", isPass);
  btn.querySelector(".eye-closed").classList.toggle("hidden", !isPass);
}

function toggleStatusDrawer() {
  $("status-drawer").classList.toggle("hidden");
}

function setLoading(btnId, loading) {
  const btn = $(btnId);
  if (!btn) return;
  btn.disabled = loading;
  const arrow = btn.querySelector(".btn-arrow");
  const spin = btn.querySelector(".spinner");
  if (arrow) arrow.classList.toggle("hidden", loading);
  if (spin) spin.classList.toggle("hidden", !loading);
}

async function apiFetch(path, options = {}) {
  if (!API_BASE) throw new Error("NCRVS backup preview: a staging server is required for this action.");
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" && !(method === "POST" && path === "/api/auth/login")) {
    throw new Error("Read-only backup. This action would change live data.");
  }
  const token = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };
  const readerKey = sessionStorage.getItem(readerKeyName);
  if (readerKey) headers["X-Preview-Key"] = readerKey;
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({ ok: false, error: "Invalid server response" }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function checkApiHealth() {
  const badge = $("api-status-badge");
  if (!badge) return;
  if (!API_BASE) {
    badge.textContent = "Backup Preview";
    return;
  }
  try {
    await apiFetch("/api/health");
    badge.textContent = "Live data · Read only";
  } catch {
    badge.textContent = "Server Offline";
    badge.style.color = "#fda4af";
    badge.style.borderColor = "rgba(251, 113, 133, 0.35)";
  }
}

async function loadSupervisors() {
  try {
    const data = await apiFetch("/api/public/supervisors");
    const select = $("reg-supervisor");
    if (!select) return;
    select.innerHTML = `<option value="">Main Admin (Depot In-Charge)</option>`;
    (data.supervisors || []).forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = s.designation ? `${s.full_name} (${s.designation})` : s.full_name;
      select.appendChild(opt);
    });
    enhanceAllSelects(document);
  } catch {
    // fallback
  }
}

// ==================== DASHBOARD CORE ====================
function showDashboard(user) {
  state.user = user;
  $("auth-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");

  const name = user.full_name || user.username;
  $("dash-name").textContent = name;
  $("welcome-user").textContent = name;
  $("dash-role").textContent = user.role;
  $("dash-avatar").textContent = name.charAt(0).toUpperCase();

  const perms = user.permissions || {};
  const isSuper = user.role === "SUPER_ADMIN" || !!perms.all;
  const canApprove = isSuper || user.role === "SUPERVISOR" || !!perms.approve_requests;
  const canReg = isSuper || !!perms.register_users;
  const canUsers = isSuper || !!perms.edit_users || !!perms.register_users;
  const canBuilder = isSuper || !!perms.manage_roles_fields || !!perms.manage_permissions;
  const canGateLogs = isSuper || !!perms.view_gate_logs || !!perms.view_logs_reports || user.role === "SUPERVISOR" || user.role === "GUARD";
  const canGateControl = isSuper || !!perms.gate_scan || !!perms.view_gate_logs || user.role === "SUPERVISOR" || user.role === "GUARD";
  const canAuditLogs = isSuper || !!perms.view_audit_logs;
  const canReports = canGateLogs || canAuditLogs;

  const setTabVis = (tab, show) => {
    const btn = document.querySelector(`.sb-item[data-tab="${tab}"]`);
    if (btn) btn.classList.toggle("hidden", !show);
  };
  setTabVis("registration", canReg);
  setTabVis("approvals", canApprove);
  setTabVis("users", canUsers);
  setTabVis("reports", canReports);
  setTabVis("gate", canGateControl);
  setTabVis("stickers", canGateControl || canUsers);
  setTabVis("builder", canBuilder);

  const auditBtn = document.querySelector('.cp-tab[data-rep="audit"]');
  if (auditBtn) auditBtn.classList.toggle("hidden", !canAuditLogs);
  const gateBtn = document.querySelector('.cp-tab[data-rep="gate"]');
  if (gateBtn) gateBtn.classList.toggle("hidden", !canGateLogs);
  const savedRep = localStorage.getItem("ncrvs_active_rep_tab");
  if (!canGateLogs && canAuditLogs) activeReportTab = "audit";
  else if (savedRep && ["gate", "directory", "individual", "approvals", "audit"].includes(savedRep)) {
    activeReportTab = (savedRep === "audit" && !canAuditLogs) ? "gate" : savedRep;
  } else {
    activeReportTab = "gate";
  }

  const savedCp = localStorage.getItem("ncrvs_active_cp_tab");
  if (savedCp && ["roles", "fields", "permissions", "selfreg", "firms", "export"].includes(savedCp)) {
    switchControlPanelTab(savedCp);
  }
  const savedStk = localStorage.getItem("ncrvs_active_stk_tab");
  if (savedStk && ["thermal", "sheet", "posters"].includes(savedStk)) {
    switchStickerStudioMode(savedStk);
  }

  const savedTab = localStorage.getItem("ncrvs_active_tab");
  const savedBtn = savedTab ? document.querySelector(`.sb-item[data-tab="${savedTab}"]`) : null;
  const savedScrollY = Number(sessionStorage.getItem("ncrvs_scroll_y") || 0);

  const bootJobs = [];
  if (isSuper) bootJobs.push(loadAdminWorkspace());
  if (canApprove) bootJobs.push(loadApprovals());
  if (canReports) bootJobs.push(loadReportExportSettings());
  if (canGateControl) bootJobs.push(loadGateDashboard());

  if (savedTab && savedBtn && !savedBtn.classList.contains("hidden")) {
    switchDashTab(savedTab);
  }

  if (savedScrollY > 0) {
    Promise.allSettled(bootJobs).then(() => {
      setTimeout(() => window.scrollTo({ top: savedScrollY, behavior: "instant" }), 120);
    });
  }

  if (user.must_change_password) {
    $("fp-new-pass").value = "";
    $("fp-confirm-pass").value = "";
    $("fp-error").classList.add("hidden");
    $("force-pass-modal").classList.remove("hidden");
  }
}

async function handleForceChangePassword(e) {
  e.preventDefault();
  const errEl = $("fp-error");
  errEl.classList.add("hidden");
  const p1 = $("fp-new-pass").value.trim();
  const p2 = $("fp-confirm-pass").value.trim();
  if (p1.length < 4) {
    errEl.textContent = "Password must be at least 4 characters.";
    errEl.classList.remove("hidden");
    return;
  }
  if (p1 !== p2) {
    errEl.textContent = "Passwords do not match.";
    errEl.classList.remove("hidden");
    return;
  }
  try {
    await apiFetch("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ new_password: p1 })
    });
    state.user.must_change_password = false;
    $("force-pass-modal").classList.add("hidden");
    showToast("Password updated! Welcome to NCRVS.", "success");
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  }
}

function showAuth() {
  state.user = null;
  $("app-view").classList.add("hidden");
  $("auth-view").classList.remove("hidden");
}

function toggleSidebar() {
  const layout = $("app-layout");
  if (!layout) return;
  const collapsed = layout.classList.toggle("collapsed");
  localStorage.setItem("ncrvs_sidebar_collapsed", collapsed ? "1" : "0");
}

function toggleMobileSidebar(open) {
  const sb = $("sidebar");
  const bd = $("sidebar-backdrop");
  if (!sb || !bd) return;
  sb.classList.toggle("mobile-open", open);
  bd.classList.toggle("hidden", !open);
}

function switchDashTab(tabName) {
  localStorage.setItem("ncrvs_active_tab", tabName);
  document.querySelectorAll(".sb-item[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  const titles = {
    overview: "Overview",
    registration: "User Registration",
    approvals: "Self-Registration Approvals",
    users: "Users & Directory",
    reports: "Reports & Logs",
    gate: "Gate Control & QR Scanner",
    stickers: "QR Sticker Print Studio",
    builder: "Control Panel"
  };
  if ($("page-title")) $("page-title").textContent = titles[tabName] || "NCRVS";
  toggleMobileSidebar(false);

  ["overview", "registration", "approvals", "users", "reports", "gate", "stickers", "builder"].forEach((t) => {
    const el = $(`tab-${t}`);
    if (el) el.classList.toggle("hidden", t !== tabName);
  });
  if (tabName !== "gate") stopGateQrScanner();
  if (tabName === "registration") {
    renderRolePills();
    renderDynamicRegForm();
  } else if (tabName === "approvals") {
    loadApprovals();
  } else if (tabName === "users") {
    renderUsersRoleFilterPills();
    renderUsersList();
  } else if (tabName === "reports") {
    switchReportTab(activeReportTab);
    loadCurrentReport();
  } else if (tabName === "gate") {
    loadGateDashboard();
  } else if (tabName === "stickers") {
    loadStickersStudio();
  } else if (tabName === "builder") {
    renderBuilderRolesGrid();
    renderBuilderRoles();
    renderBuilderFields();
    renderPermRoles();
    renderRolePermsGrid();
    renderFirmsGrid();
  }
}

function switchControlPanelTab(cpTab) {
  localStorage.setItem("ncrvs_active_cp_tab", cpTab);
  document.querySelectorAll(".cp-tab[data-cp]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.cp === cpTab);
  });
  ["roles", "fields", "permissions", "selfreg", "firms", "export"].forEach((t) => {
    const el = $(`cp-pane-${t}`);
    if (el) el.classList.toggle("hidden", t !== cpTab);
  });
  if (cpTab === "permissions") {
    renderPermRoles();
    renderRolePermsGrid();
  } else if (cpTab === "selfreg") {
    loadSelfRegAdminSettings();
  } else if (cpTab === "firms") {
    renderFirmsGrid();
  } else if (cpTab === "export") {
    loadExportAdminSettings();
  }
}

function openSelfRegFieldBuilder() {
  state.activeBuilderRole = "SELF_REG";
  switchControlPanelTab("fields");
  renderBuilderRoles();
  loadFieldsForRole("SELF_REG");
}

async function loadSelfRegAdminSettings() {
  try {
    const res = await apiFetch("/api/admin/settings");
    const s = res.settings || {};
    if ($("cp-sr-enabled")) $("cp-sr-enabled").checked = s.self_reg_enabled !== "0";
    if ($("cp-sr-supervisor")) $("cp-sr-supervisor").checked = s.self_reg_show_supervisor !== "0";
    if ($("cp-sr-title")) $("cp-sr-title").value = s.self_reg_title || "Register Vehicle";
    if ($("cp-sr-subtitle")) $("cp-sr-subtitle").value = s.self_reg_subtitle || "";
    if ($("cp-sr-admin-mode")) {
      $("cp-sr-admin-mode").value = s.self_reg_approver_admin_mode || "none";
      syncCustomSelect($("cp-sr-admin-mode"));
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleSaveSelfRegSettings(e) {
  e.preventDefault();
  const payload = {
    self_reg_enabled: $("cp-sr-enabled").checked ? "1" : "0",
    self_reg_show_supervisor: $("cp-sr-supervisor").checked ? "1" : "0",
    self_reg_title: $("cp-sr-title").value.trim() || "Register Vehicle",
    self_reg_subtitle: $("cp-sr-subtitle").value.trim(),
    self_reg_approver_admin_mode: $("cp-sr-admin-mode")?.value || "none"
  };
  try {
    await apiFetch("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    showToast("Self-Registration settings saved!", "success");
    await loadSelfRegConfig();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openBuilderForCurrentRole() {
  state.activeBuilderRole = state.activeRegRole;
  switchDashTab("builder");
  switchControlPanelTab("fields");
  loadFieldsForRole(state.activeBuilderRole);
}

async function loadAdminWorkspace() {
  if (state.user?.role !== "SUPER_ADMIN") return;
  try {
    const [rolesRes, usersRes, firmsRes] = await Promise.all([
      apiFetch("/api/admin/roles"),
      apiFetch("/api/admin/users"),
      apiFetch("/api/admin/firms")
    ]);
    state.roles = rolesRes.roles || [];
    state.users = usersRes.users || [];
    state.firms = firmsRes.firms || [];

    const nonAdminRoles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
    if (nonAdminRoles.length && !nonAdminRoles.some((r) => r.role_key === state.activeRegRole)) {
      state.activeRegRole = nonAdminRoles[0].role_key;
    }
    if (nonAdminRoles.length && !nonAdminRoles.some((r) => r.role_key === state.activeBuilderRole)) {
      state.activeBuilderRole = nonAdminRoles[0].role_key;
    }

    $("stat-roles-count").textContent = nonAdminRoles.length;
    $("stat-users-count").textContent = state.users.length;
    if ($("sb-roles-pill")) $("sb-roles-pill").textContent = nonAdminRoles.length;
    if ($("sb-users-pill")) $("sb-users-pill").textContent = state.users.length;

    await Promise.all([
      loadFieldsForRole(state.activeRegRole),
      loadFieldsForRole("SELF_REG"),
      state.activeBuilderRole !== state.activeRegRole && state.activeBuilderRole !== "SELF_REG"
        ? loadFieldsForRole(state.activeBuilderRole)
        : Promise.resolve()
    ]);

    renderRolePills();
    renderDynamicRegForm();
    renderUsersRoleFilterPills();
    renderUsersList();
    renderBuilderRolesGrid();
    renderBuilderRoles();
    renderBuilderFields();
    renderPermRoles();
    renderRolePermsGrid();
    renderFirmsGrid();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadFieldsForRole(roleKey) {
  if (!roleKey) return;
  const res = await apiFetch(`/api/admin/roles/${encodeURIComponent(roleKey)}/fields`);
  state.fieldsByRole[roleKey] = res.fields || [];
  if (roleKey === state.activeRegRole) renderDynamicRegForm();
  if (roleKey === state.activeBuilderRole) renderBuilderFields();
}

// ==================== REGISTRATION PAGE ====================
function renderRolePills() {
  const host = $("reg-role-pills");
  if (!host) return;
  const roles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
  host.innerHTML = roles
    .map((r) => {
      const active = r.role_key === state.activeRegRole ? "active" : "";
      const cnt = state.users.filter((u) => u.role === r.role_key).length;
      return `<button type="button" class="role-pill ${active}" onclick="selectRegRole('${esc(r.role_key)}')">
        <span>${esc(r.role_name)}</span>
        <span class="pill-cnt">${cnt}</span>
      </button>`;
    })
    .join("");
}

async function selectRegRole(roleKey) {
  state.activeRegRole = roleKey;
  renderRolePills();
  await loadFieldsForRole(roleKey);
  renderUsersList();
}

function renderDynamicRegForm() {
  const grid = $("dynamic-fields-grid");
  const errEl = $("reg-form-error");
  if (errEl) errEl.classList.add("hidden");
  if (!grid) return;

  const roleObj = state.roles.find((r) => r.role_key === state.activeRegRole);
  $("reg-form-title").textContent = roleObj ? `Register ${roleObj.role_name}` : "Register User";
  $("reg-form-sub").textContent = roleObj?.description || "Fill in the fields configured by Super Admin.";

  const fields = (state.fieldsByRole[state.activeRegRole] || []).filter((f) => Number(f.is_enabled) === 1);
  if (!fields.length) {
    grid.innerHTML = `<div class="muted-sm full-span">No visible fields configured for this User Type. Click "Customize Fields" to add fields.</div>`;
    return;
  }

  grid.innerHTML = fields
    .map((f) => {
      const reqStar = Number(f.is_required) === 1 ? " *" : "";
      const reqAttr = Number(f.is_required) === 1 ? "required" : "";
      const id = `dyn_${f.field_key}`;
      const spanClass = f.field_type === "textarea" ? "full-span" : "";
      let opts = [];
      try { opts = JSON.parse(f.options_json || "[]"); } catch { opts = []; }

      let controlHtml = "";
      if (f.field_type === "select" || f.field_type === "firm_select" || f.field_type === "approver") {
        controlHtml = buildDynamicControlHtml(f);
      } else if (f.field_type === "textarea") {
        controlHtml = `<div class="input-wrap no-icon">
          <textarea id="${esc(id)}" data-field-key="${esc(f.field_key)}" placeholder="${esc(f.placeholder)}" ${reqAttr}></textarea>
        </div>`;
      } else if (f.field_type === "aadhaar") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="text" maxlength="12" inputmode="numeric"
            placeholder="${esc(f.placeholder || "12-digit Aadhaar")}"
            oninput="handleAadhaarLive(this)" ${reqAttr} />
          <span class="aadhaar-status-icon hidden" id="${esc(id)}_icon"></span>
        </div>`;
      } else if (f.field_type === "photo") {
        controlHtml = buildPhotoControlHtml(id, f, reqAttr);
      } else if (f.field_type === "vehicle_no") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" class="mono uppercase" type="text"
            placeholder="${esc(f.placeholder || "UP78AB1234")}"
            oninput="this.value=this.value.replace(/\\s+/g,'').toUpperCase()" ${reqAttr} />
        </div>`;
      } else if (f.field_type === "tel") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="tel" maxlength="10" inputmode="numeric"
            placeholder="${esc(f.placeholder || "10-digit mobile")}"
            oninput="this.value=this.value.replace(/\\D/g,'').slice(0,10)" ${reqAttr} />
        </div>`;
      } else if (f.field_type === "password") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="password"
            placeholder="${esc(f.placeholder || "Minimum 4 characters")}" ${reqAttr} />
          <button type="button" class="eye-btn" onclick="togglePassword('${esc(id)}', this)" aria-label="Show password">
            <svg class="eye-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <svg class="eye-closed hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
          </button>
        </div>`;
      } else {
        const inputType = ["number", "date"].includes(f.field_type) ? f.field_type : "text";
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="${inputType}"
            placeholder="${esc(f.placeholder)}" ${reqAttr} />
        </div>`;
      }

      return `<div class="field ${spanClass}" id="field_wrap_${esc(f.field_key)}">
        <label for="${esc(id)}">${esc(f.label)}${reqStar}</label>
        <div class="dyn-control-host">${controlHtml}</div>
      </div>`;
    })
    .join("");
  enhanceAllSelects(grid);

  // Bind conditional rules evaluation on any field change
  grid.querySelectorAll("input, select, textarea").forEach((inp) => {
    inp.addEventListener("change", applyConditionalRules);
    if (inp.tagName !== "SELECT") inp.addEventListener("input", applyConditionalRules);
  });
  applyConditionalRules();
}

function buildDynamicControlHtml(f, overrideMode = null, overrideOptions = null, overridePlaceholder = null, overrideReq = null, prefix = "dyn_") {
  const id = `${prefix}${f.field_key}`;
  const mode = overrideMode || f.field_type;
  const placeholder = overridePlaceholder !== null ? overridePlaceholder : (f.placeholder || "");
  const isReq = overrideReq !== null ? overrideReq : (Number(f.is_required) === 1);
  const reqAttr = isReq ? "required" : "";
  let opts = overrideOptions;
  if (!Array.isArray(opts)) {
    try { opts = JSON.parse(f.options_json || "[]"); } catch { opts = []; }
  }

  if (mode === "select") {
    return `<div class="input-wrap no-icon">
      <select id="${esc(id)}" data-field-key="${esc(f.field_key)}" ${reqAttr}>
        <option value="">Select ${esc(f.label)}</option>
        ${opts.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
      </select>
    </div>`;
  }
  if (mode === "firm_select") {
    const firms = getFirmsList();
    return `<div class="input-wrap no-icon">
      <select id="${esc(id)}" data-field-key="${esc(f.field_key)}" ${reqAttr}>
        <option value="">Select Contractor Firm</option>
        ${firms.map((fm) => `<option value="${esc(fm.firm_name)}">${esc(fm.firm_name)}</option>`).join("")}
      </select>
    </div>`;
  }
  if (mode === "approver") {
    return `<div class="input-wrap no-icon">
      <select id="${esc(id)}" data-field-key="${esc(f.field_key)}" ${reqAttr}>
        ${buildFilteredApproverOptions(prefix)}
      </select>
    </div>`;
  }
  const inputType = ["number", "date"].includes(mode) ? mode : "text";
  return `<div class="input-wrap no-icon">
    <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="${inputType}" placeholder="${esc(placeholder)}" ${reqAttr} />
  </div>`;
}

function applyConditionalRules() {
  const fields = (state.fieldsByRole[state.activeRegRole] || []).filter((f) => Number(f.is_enabled) === 1);
  for (const f of fields) {
    if (f.field_type === "approver") {
      const apSel = $(`dyn_${f.field_key}`);
      if (apSel) {
        const prev = apSel.value;
        apSel.innerHTML = buildFilteredApproverOptions("dyn_");
        if (prev) apSel.value = prev;
        syncCustomSelect(apSel);
      }
    }
    let rules = {};
    try { rules = JSON.parse(f.rules_json || "{}"); } catch { rules = {}; }
    if (!rules.depends_on || !Array.isArray(rules.cases) || !rules.cases.length) continue;

    const wrap = $(`field_wrap_${f.field_key}`);
    const parentEl = $(`dyn_${rules.depends_on}`);
    if (!wrap || !parentEl) continue;

    const parentVal = getFieldValue(parentEl).toLowerCase();
    const matched = rules.cases.find((c) => String(c.when || "").trim().toLowerCase() === parentVal);

    if (matched && matched.action === "hide") {
      wrap.classList.add("hidden");
      const cur = $(`dyn_${f.field_key}`);
      if (cur) cur.value = "";
      continue;
    }

    wrap.classList.remove("hidden");
    const host = wrap.querySelector(".dyn-control-host");
    if (!host) continue;

    const targetSig = matched
      ? `${matched.input_mode}|${(matched.options || []).join(",")}|${matched.placeholder || ""}|${matched.required ? 1 : 0}`
      : `DEFAULT|${f.field_type}`;

    if (wrap.dataset.condSig === targetSig) continue;
    wrap.dataset.condSig = targetSig;

    const lbl = wrap.querySelector("label");
    if (matched) {
      if (lbl) lbl.textContent = `${f.label}${matched.required ? " *" : ""}`;
      host.innerHTML = buildDynamicControlHtml(f, matched.input_mode, matched.options || [], matched.placeholder || "", !!matched.required);
    } else {
      if (lbl) lbl.textContent = `${f.label}${Number(f.is_required) === 1 ? " *" : ""}`;
      host.innerHTML = buildDynamicControlHtml(f);
    }
    // Remove stale other-wrap if any
    const oldOther = wrap.querySelector(".cselect-other-wrap");
    if (oldOther) oldOther.remove();
    enhanceAllSelects(host);
    host.querySelectorAll("input, select, textarea").forEach((inp) => {
      inp.addEventListener("change", applyConditionalRules);
    });
  }
}

// ==================== VERHOEFF AADHAAR VERIFICATION (FROM NCC-BIKE-SECURITY) ====================
const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
  [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]
];

function verifyAadhaarClient(raw) {
  const d = String(raw || "").replace(/\D/g, "").slice(0, 12);
  if (!d) return { status: "EMPTY", valid: false, digits: "" };
  if (d.length < 12) return { status: "INCOMPLETE", valid: false, digits: d };
  if (d[0] === "0" || d[0] === "1" || /^(\d)\1{11}$/.test(d)) {
    return { status: "INVALID", valid: false, digits: d };
  }
  let c = 0;
  for (let i = 0; i < 12; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(d[11 - i])]];
  }
  return c === 0
    ? { status: "VALID", valid: true, digits: d }
    : { status: "INVALID", valid: false, digits: d };
}

function handleAadhaarLive(input) {
  input.value = input.value.replace(/\D/g, "").slice(0, 12);
  const iconEl = $(`${input.id}_icon`);
  const res = verifyAadhaarClient(input.value);

  input.classList.remove("aadhaar-valid", "aadhaar-invalid");
  if (!iconEl) return;

  if (res.status === "EMPTY") {
    iconEl.classList.add("hidden");
    iconEl.classList.remove("valid", "invalid");
    iconEl.innerHTML = "";
  } else if (res.valid) {
    input.classList.add("aadhaar-valid");
    iconEl.classList.remove("hidden", "invalid");
    iconEl.classList.add("valid");
    iconEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>`;
  } else {
    input.classList.add("aadhaar-invalid");
    iconEl.classList.remove("hidden", "valid");
    iconEl.classList.add("invalid");
    iconEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  }
}

function getFieldValue(el) {
  if (!el) return "";
  const val = el.value.trim();
  if (el.tagName === "SELECT" && /^(other|others)$/i.test(val)) {
    const scope = el.closest(".field") || el.closest(".cselect")?.parentElement;
    const otherInp = scope?.querySelector(".cselect-other-input");
    if (otherInp && otherInp.value.trim()) return otherInp.value.trim();
  }
  return val;
}

async function handleCreateUser(e) {
  e.preventDefault();
  const errEl = $("reg-form-error");
  errEl.classList.add("hidden");

  const isSuperAdmin = state.user?.role === "SUPER_ADMIN";
  const fields = (state.fieldsByRole[state.activeRegRole] || []).filter((f) => Number(f.is_enabled) === 1);
  const payload = {};
  for (const f of fields) {
    const el = $(`dyn_${f.field_key}`);
    if (!el) continue;
    const val = getFieldValue(el);
    if (!isSuperAdmin && Number(f.is_required) === 1 && !val) {
      errEl.textContent = `${f.label} is required.`;
      errEl.classList.remove("hidden");
      el.focus();
      return;
    }
    if (!isSuperAdmin && f.field_type === "aadhaar" && val && !verifyAadhaarClient(val).valid) {
      errEl.textContent = `Please enter a valid 12-digit ${f.label}.`;
      errEl.classList.remove("hidden");
      el.focus();
      return;
    }
    payload[f.field_key] = val;
  }

  setLoading("reg-submit-btn", true);
  try {
    const res = await apiFetch("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ role: state.activeRegRole, data: payload })
    });
    showToast(`Registered ${res.user.full_name} (@${res.user.username})`, "success");
    renderDynamicRegForm();
    await loadAdminWorkspace();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  } finally {
    setLoading("reg-submit-btn", false);
  }
}

let usersFilterRole = "";
let usersViewMode = localStorage.getItem("ncrvs_users_view") || "card";

function setUsersViewMode(mode) {
  usersViewMode = mode === "table" ? "table" : "card";
  localStorage.setItem("ncrvs_users_view", usersViewMode);
  if ($("dir-view-card")) $("dir-view-card").classList.toggle("active", usersViewMode === "card");
  if ($("dir-view-table")) $("dir-view-table").classList.toggle("active", usersViewMode === "table");
  renderUsersList();
}

function setUsersRoleFilter(roleKey) {
  usersFilterRole = roleKey;
  renderUsersRoleFilterPills();
  renderUsersList();
}

function renderUsersRoleFilterPills() {
  const host = $("users-role-filter-pills");
  if (!host) return;
  const roles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
  const allBtn = `<button type="button" class="role-pill ${usersFilterRole === "" ? "active" : ""}" onclick="setUsersRoleFilter('')">
    <span>All Users</span>
    <span class="pill-cnt">${state.users.length}</span>
  </button>`;
  const roleBtns = roles
    .map((r) => {
      const cnt = state.users.filter((u) => u.role === r.role_key).length;
      return `<button type="button" class="role-pill ${usersFilterRole === r.role_key ? "active" : ""}" onclick="setUsersRoleFilter('${esc(r.role_key)}')">
        <span>${esc(r.role_name)}</span>
        <span class="pill-cnt">${cnt}</span>
      </button>`;
    })
    .join("");
  host.innerHTML = allBtn + roleBtns;
}

function renderUsersList() {
  // Update KPI strip
  const totalUsers = state.users.length;
  const activeUsers = state.users.filter((u) => Number(u.is_active) === 1).length;
  const totalVehicles = state.users.reduce((sum, u) => sum + (u.vehicles?.length || 0), 0);
  const seniors = state.users.filter((u) => u.role === "SUPER_ADMIN" || u.role === "SUPERVISOR").length;
  if ($("kpi-total-users")) $("kpi-total-users").textContent = totalUsers;
  if ($("kpi-active-users")) $("kpi-active-users").textContent = activeUsers;
  if ($("kpi-total-vehicles")) $("kpi-total-vehicles").textContent = totalVehicles;
  if ($("kpi-seniors")) $("kpi-seniors").textContent = seniors;

  const host = $("users-list");
  if (!host) return;
  const q = ($("users-search")?.value || "").trim().toLowerCase();
  const filtered = state.users.filter((u) => {
    if (usersFilterRole && u.role !== usersFilterRole) return false;
    const vehText = (u.vehicles || []).map((v) => v.vehicle_no).join(" ").toLowerCase();
    const matchesSearch = !q ||
      u.full_name.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      (u.mobile || "").includes(q) ||
      vehText.includes(q) ||
      (u.extra_data_json || "").toLowerCase().includes(q);
    return matchesSearch;
  });

  $("users-count-lbl").textContent = filtered.length;
  if ($("dir-view-card")) $("dir-view-card").classList.toggle("active", usersViewMode === "card");
  if ($("dir-view-table")) $("dir-view-table").classList.toggle("active", usersViewMode === "table");

  if (!filtered.length) {
    host.className = "";
    host.innerHTML = `<div class="glass-panel muted-sm">No matching users found.</div>`;
    return;
  }

  if (usersViewMode === "table") {
    host.className = "";
    const shortType = (t) => (/4-?w/i.test(t) ? "4W" : /comm/i.test(t) ? "CV" : /2-?w/i.test(t) ? "2W" : t);
    const rowsHtml = filtered
      .map((u) => {
        const roleObj = state.roles.find((r) => r.role_key === u.role);
        const roleLabel = roleObj ? roleObj.role_name : u.role;
        const roleClass = u.role === "SUPER_ADMIN" ? "admin" : u.role === "GUARD" ? "guard" : u.role === "RIDER" ? "rider" : "";
        const isActive = Number(u.is_active) === 1;
        const isMainAdmin = u.username === "admin";
        const vehicles = u.vehicles || [];
        const vehChipsHtml = vehicles
          .map((v) => `<span class="veh-chip">${esc(v.vehicle_no)} <small>${esc(shortType(v.vehicle_type))}</small><button type="button" class="veh-chip-del" title="Remove vehicle" onclick="deleteExtraVehicle(${v.id}, '${esc(v.vehicle_no)}')">&times;</button></span>`)
          .join("");

        return `<tr>
          <td>
            <div class="tbl-user">
              <div class="tbl-avatar">
                ${esc(u.full_name.charAt(0).toUpperCase())}
                <span class="u-status-dot ${isActive ? "" : "off"}"></span>
              </div>
              <div>
                <strong>${esc(u.full_name)}</strong>
                <span class="mono">@${esc(u.username)}</span>
              </div>
            </div>
          </td>
          <td>
            <span class="u-role-tag ${roleClass}">${esc(roleLabel)}</span>
            <span class="tbl-sub-txt">${esc(u.designation || u.department || "Depot User")}</span>
          </td>
          <td>
            <div class="mono" style="font-size:0.78rem;">${esc(u.mobile || "—")}</div>
          </td>
          <td>
            ${isMainAdmin ? `<span class="muted-sm">—</span>` : `<div class="tbl-vehicles">${vehChipsHtml}<button type="button" class="btn-add-veh" onclick="openVehicleModal(${u.id}, '${esc(u.full_name)}')">+ Add</button></div>`}
          </td>
          <td>
            <div class="tbl-actions">
              ${(u.vehicles && u.vehicles.length) ? `<button type="button" class="tbl-icon-btn" title="Digital QR Gate Pass" onclick="openQrPassModal(${u.id})">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
              </button>` : ""}
              <button type="button" class="tbl-icon-btn" title="Edit User &amp; Password" onclick="openEditUserModal(${u.id})">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              ${(u.vehicles && u.vehicles.length) ? `<button type="button" class="u-act-btn" onclick="openQrPassModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            QR Pass
          </button>` : ""}
          ${isMainAdmin ? "" : `<button type="button" class="tbl-icon-btn promote" title="Promote / Change Role" onclick="openPromoteModal(${u.id})">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 11 12 6 7 11"/><polyline points="17 18 12 13 7 18"/></svg>
              </button>
              <button type="button" class="tbl-icon-btn perms" title="Assign Permissions" onclick="openUserPermsModal(${u.id})">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              </button>
              <button type="button" class="tbl-icon-btn danger" title="Delete User" onclick="deleteUser(${u.id}, '${esc(u.full_name)}')">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>`}
            </div>
          </td>
        </tr>`;
      })
      .join("");

    host.innerHTML = `<div class="dir-table-wrap">
      <table class="dir-table">
        <thead>
          <tr>
            <th>User</th>
            <th>Role &amp; Dept</th>
            <th>Mobile &amp; Pass</th>
            <th>Vehicles</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
    return;
  }

  host.className = "dir-cards-grid";

  host.innerHTML = filtered
    .map((u) => {
      const roleObj = state.roles.find((r) => r.role_key === u.role);
      const roleLabel = roleObj ? roleObj.role_name : u.role;
      const roleClass = u.role === "SUPER_ADMIN" ? "admin" : u.role === "GUARD" ? "guard" : u.role === "RIDER" ? "rider" : "";
      const isActive = Number(u.is_active) === 1;
      const isMainAdmin = u.username === "admin";
      const vehicles = u.vehicles || [];
      let permsObj = {};
      try { permsObj = JSON.parse(u.permissions_json || "{}"); } catch { permsObj = {}; }
      const permCount = permsObj.all ? "All Rights" : `${Object.values(permsObj).filter(Boolean).length} Perms`;

      const vehChipsHtml = vehicles
        .map((v) => `<span class="veh-chip">${esc(v.vehicle_no)} <small>${esc(v.vehicle_type)}</small><button type="button" class="veh-chip-del" title="Remove vehicle" onclick="deleteExtraVehicle(${v.id}, '${esc(v.vehicle_no)}')">&times;</button></span>`)
        .join("");

      return `<article class="u-card">
        <div>
          <div class="u-card-head">
            <div class="u-card-identity">
              <div class="u-card-avatar">
                ${esc(u.full_name.charAt(0).toUpperCase())}
                <span class="u-status-dot ${isActive ? "" : "off"}" title="${isActive ? "Active" : "Disabled"}"></span>
              </div>
              <div class="u-card-title">
                <h4>${esc(u.full_name)}</h4>
                <span class="mono">@${esc(u.username)}</span>
              </div>
            </div>
            <span class="u-role-tag ${roleClass}">${esc(roleLabel)}</span>
          </div>

          <div class="u-card-meta">
            <div class="u-meta-item" title="Designation / Department">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>
              <span>${esc(u.designation || u.department || "Depot User")}</span>
            </div>
            <div class="u-meta-item" title="Mobile Number">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <span class="mono">${esc(u.mobile || "Not set")}</span>
            </div>
            <div class="u-meta-item" title="Click to reveal password">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
            </div>
            <div class="u-meta-item" title="Account Status &amp; Rights">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>${esc(permCount)} &bull; ${isActive ? "Active" : "Disabled"}</span>
            </div>
          </div>

          ${(u.vehicles && u.vehicles.length) ? `<button type="button" class="u-act-btn" onclick="openQrPassModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            QR Pass
          </button>` : ""}
          ${isMainAdmin ? "" : `<div class="u-card-vehicles">
            ${vehChipsHtml}
            <button type="button" class="btn-add-veh" onclick="openVehicleModal(${u.id}, '${esc(u.full_name)}')">+ Add Vehicle</button>
          </div>`}
        </div>

        <div class="u-card-footer ${isMainAdmin ? "single" : ""}">
          <button type="button" class="u-act-btn" onclick="openEditUserModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Edit
          </button>
          ${(u.vehicles && u.vehicles.length) ? `<button type="button" class="u-act-btn" onclick="openQrPassModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            QR Pass
          </button>` : ""}
          ${isMainAdmin ? "" : `
          <button type="button" class="u-act-btn promote" onclick="openPromoteModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="17 11 12 6 7 11"/><polyline points="17 18 12 13 7 18"/></svg>
            Promote
          </button>
          <button type="button" class="u-act-btn perms" onclick="openUserPermsModal(${u.id})">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            Perms
          </button>
          <button type="button" class="u-act-btn danger" onclick="deleteUser(${u.id}, '${esc(u.full_name)}')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            Delete
          </button>`}
        </div>
      </article>`;
    })
    .join("");
}

function toggleShowPass(btn, plain) {
  const shown = btn.dataset.shown === "1";
  if (shown) {
    btn.dataset.shown = "0";
    btn.innerHTML = "&#128273; &bull;&bull;&bull;&bull;";
  } else {
    btn.dataset.shown = "1";
    btn.textContent = `🔑 ${plain}`;
  }
}

function isContractorUser(u) {
  if (!u) return false;
  if (u.firm_id) return true;
  try {
    const extra = JSON.parse(u.extra_data_json || "{}");
    return String(extra.category || "").toLowerCase() === "contractor";
  } catch {
    return false;
  }
}

function openEditUserModal(userId) {
  const u = state.users.find((x) => x.id === userId);
  if (!u) return;
  $("edit-user-id").value = u.id;
  $("edit-user-lbl").textContent = `@${u.username} (${u.role})`;
  $("edit-user-name").value = u.full_name || "";
  $("edit-user-mobile").value = u.mobile || "";
  $("edit-user-desig").value = u.designation || "";
  $("edit-user-dept").value = u.department || "";
  $("edit-user-username").value = u.username || "";
  $("edit-user-username").disabled = u.username === "admin";
  $("edit-user-pass").value = u.admin_plain_pass || "";
  const efSel = $("edit-user-firm");
  if (efSel) {
    const firmWrap = efSel.closest(".field");
    if (firmWrap) firmWrap.classList.remove("hidden");
    efSel.innerHTML = `<option value="">None (No Firm Linked)</option>` +
      state.firms.map((fm) => `<option value="${fm.id}">${esc(fm.firm_name)}</option>`).join("");
    efSel.value = u.firm_id ? String(u.firm_id) : "";
    syncCustomSelect(efSel);
  }
  const delBtn = $("edit-user-delete-btn");
  if (delBtn) delBtn.classList.toggle("hidden", u.username === "admin");
  $("edit-user-modal").classList.remove("hidden");
}

function closeEditUserModal() {
  $("edit-user-modal").classList.add("hidden");
}

async function deleteUserFromModal() {
  const userId = Number($("edit-user-id").value);
  const name = $("edit-user-name").value || "this user";
  closeEditUserModal();
  await deleteUser(userId, name);
}

async function handleSaveEditUser(e) {
  e.preventDefault();
  const userId = $("edit-user-id").value;
  const payload = {
    full_name: $("edit-user-name").value.trim(),
    mobile: $("edit-user-mobile").value.trim(),
    designation: $("edit-user-desig").value.trim(),
    department: $("edit-user-dept").value.trim(),
    firm_id: $("edit-user-firm")?.value || null,
    username: $("edit-user-username").value.trim(),
    password: $("edit-user-pass").value.trim()
  };
  try {
    await apiFetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
    closeEditUserModal();
    showToast("User updated successfully!", "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openPromoteModal(userId) {
  const user = state.users.find((u) => u.id === userId);
  if (!user) return;
  $("promote-user-id").value = user.id;
  $("promote-user-lbl").textContent = `${user.full_name} (@${user.username}) — Current: ${user.role}`;
  const sel = $("promote-role-select");
  sel.innerHTML = state.roles
    .filter((r) => r.role_key !== "SUPER_ADMIN")
    .map((r) => `<option value="${esc(r.role_key)}">${esc(r.role_name)} (${esc(r.role_key)})</option>`)
    .join("");
  sel.value = user.role;
  syncCustomSelect(sel);
  $("promote-designation").value = user.designation || "";
  $("promote-department").value = user.department || "";
  const pfSel = $("promote-firm-select");
  if (pfSel) {
    const firmWrap = pfSel.closest(".field");
    if (firmWrap) firmWrap.classList.remove("hidden");
    pfSel.innerHTML = `<option value="">None (No Firm Linked)</option>` +
      state.firms.map((fm) => `<option value="${fm.id}">${esc(fm.firm_name)}</option>`).join("");
    pfSel.value = user.firm_id ? String(user.firm_id) : "";
    syncCustomSelect(pfSel);
  }
  $("promote-modal").classList.remove("hidden");
}

function closePromoteModal() {
  $("promote-modal").classList.add("hidden");
}

async function handlePromoteUser(e) {
  e.preventDefault();
  const userId = $("promote-user-id").value;
  const role = $("promote-role-select").value;
  const designation = $("promote-designation").value.trim();
  const department = $("promote-department").value.trim();
  const firm_id = $("promote-firm-select")?.value || null;
  try {
    await apiFetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role, designation, department, firm_id })
    });
    closePromoteModal();
    showToast(`User promoted / updated!`, "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== CONTRACTOR FIRMS MANAGEMENT ====================
function renderFirmsGrid() {
  const host = $("firms-grid");
  if (!host) return;
  if (!state.firms.length) {
    host.innerHTML = `<div class="muted-sm">No contractor firms added yet. Click "Add Contractor Firm" to create one.</div>`;
    return;
  }
  host.innerHTML = state.firms
    .map((f) => `<div class="cp-role-card">
      <div>
        <div class="cp-role-top">
          <div>
            <strong>${esc(f.firm_name)}</strong>
            <span class="mono">${esc(f.section || "General Section")}</span>
          </div>
          <div class="b-field-actions">
            <button type="button" class="btn-icon" title="Edit Firm" onclick="openFirmModal(${f.id})">&#9998;</button>
            <button type="button" class="btn-icon danger" title="Delete Firm" onclick="deleteFirm(${f.id}, '${esc(f.firm_name)}')">&times;</button>
          </div>
        </div>
        <p class="cp-role-desc" style="margin-top:0.55rem;">Contract: ${esc(f.contract_no || "Not specified")}</p>
      </div>
      <div class="cp-role-foot">
        <span class="muted-sm">${f.user_count || 0} linked user(s)</span>
        <span class="m-badge active">${Number(f.is_active) === 1 ? "Active" : "Inactive"}</span>
      </div>
    </div>`)
    .join("");
}

function openFirmModal(firmId = null) {
  const existing = firmId ? state.firms.find((f) => f.id === firmId) : null;
  $("firm-edit-id").value = existing ? existing.id : "";
  $("firm-modal-title").textContent = existing ? `Edit Firm (${existing.firm_name})` : "Add Contractor Firm";
  $("firm-name-input").value = existing ? existing.firm_name : "";
  $("firm-section-input").value = existing ? existing.section || "" : "";
  $("firm-contract-input").value = existing ? existing.contract_no || "" : "";
  $("firm-modal").classList.remove("hidden");
}

function closeFirmModal() {
  $("firm-modal").classList.add("hidden");
}

async function handleSaveFirm(e) {
  e.preventDefault();
  const editId = $("firm-edit-id").value;
  const body = {
    firm_name: $("firm-name-input").value.trim(),
    section: $("firm-section-input").value.trim(),
    contract_no: $("firm-contract-input").value.trim()
  };
  if (!body.firm_name) return;
  try {
    if (editId) {
      await apiFetch(`/api/admin/firms/${editId}`, { method: "PUT", body: JSON.stringify(body) });
      showToast("Firm updated.", "success");
    } else {
      await apiFetch("/api/admin/firms", { method: "POST", body: JSON.stringify(body) });
      showToast(`Added firm "${body.firm_name}".`, "success");
    }
    closeFirmModal();
    await loadAdminWorkspace();
    await loadSelfRegConfig();
  } catch (err) {
    showToast(err.message, "error");
  }
}

let inAppDialogResolver = null;
function openInAppDialog({ title = "Confirm Action", message = "", confirmLabel = "Confirm", danger = false, withInput = false, placeholder = "Optional remarks..." }) {
  return new Promise((resolve) => {
    inAppDialogResolver = resolve;
    if ($("inapp-dlg-title")) $("inapp-dlg-title").textContent = title;
    if ($("inapp-dlg-msg")) $("inapp-dlg-msg").textContent = message;
    const inpWrap = $("inapp-dlg-input-wrap");
    const inp = $("inapp-dlg-input");
    if (inpWrap) inpWrap.classList.toggle("hidden", !withInput);
    if (inp) {
      inp.value = "";
      inp.placeholder = placeholder;
    }
    const okBtn = $("inapp-dlg-ok-btn");
    if (okBtn) {
      okBtn.textContent = confirmLabel;
      okBtn.className = danger ? "btn-secondary rose" : "btn-primary sm-btn";
    }
    $("inapp-dialog-modal")?.classList.remove("hidden");
    if (withInput && inp) setTimeout(() => inp.focus(), 50);
  });
}

function submitInAppDialog() {
  const withInput = !$("inapp-dlg-input-wrap")?.classList.contains("hidden");
  const val = withInput ? ($("inapp-dlg-input")?.value || "") : true;
  resolveInAppDialog(val);
}

function resolveInAppDialog(val) {
  $("inapp-dialog-modal")?.classList.add("hidden");
  if (inAppDialogResolver) {
    const fn = inAppDialogResolver;
    inAppDialogResolver = null;
    fn(val);
  }
}

async function deleteFirm(firmId, firmName) {
  const ok = await openInAppDialog({
    title: "Delete Contractor Firm",
    message: `Delete firm "${firmName}"?`,
    confirmLabel: "Delete Firm",
    danger: true
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/admin/firms/${firmId}`, { method: "DELETE" });
    showToast(`Deleted "${firmName}".`, "success");
    await loadAdminWorkspace();
    await loadSelfRegConfig();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openVehicleModal(userId, fullName) {
  $("veh-modal-user-id").value = userId;
  $("veh-modal-user-lbl").textContent = `Attach additional vehicle to ${fullName}`;
  $("extra-veh-no").value = "";
  $("extra-veh-model").value = "";
  $("extra-veh-dl").value = "";
  clearPhotoField("extra-veh-photo");
  syncCustomSelect($("extra-veh-type"));
  $("vehicle-modal").classList.remove("hidden");
}

function closeVehicleModal() {
  $("vehicle-modal").classList.add("hidden");
}

async function handleAddExtraVehicle(e) {
  e.preventDefault();
  const userId = $("veh-modal-user-id").value;
  const payload = {
    vehicle_no: $("extra-veh-no").value.trim(),
    vehicle_type: $("extra-veh-type").value,
    vehicle_model: $("extra-veh-model").value.trim(),
    dl_no: $("extra-veh-dl").value.trim(),
    vehicle_photo: $("extra-veh-photo")?.value || ""
  };
  try {
    await apiFetch(`/api/admin/users/${userId}/vehicles`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    closeVehicleModal();
    showToast(`Added vehicle ${payload.vehicle_no}!`, "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function deleteExtraVehicle(vehId, vehNo) {
  const ok = await openInAppDialog({
    title: "Remove Vehicle",
    message: `Remove vehicle "${vehNo}"?`,
    confirmLabel: "Remove",
    danger: true
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/admin/vehicles/${vehId}`, { method: "DELETE" });
    showToast(`Removed vehicle ${vehNo}.`, "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function toggleUserActive(id, nextState) {
  try {
    await apiFetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: nextState })
    });
    showToast("User status updated.", "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function deleteUser(id, name) {
  const ok = await openInAppDialog({
    title: "Delete User",
    message: `Delete user "${name}" and all associated records?`,
    confirmLabel: "Delete User",
    danger: true
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/admin/users/${id}`, { method: "DELETE" });
    showToast("User deleted.", "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== USER TYPES & FIELD BUILDER ====================
function renderBuilderRoles() {
  const host = $("builder-roles-list");
  if (!host) return;
  const roles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
  const allItems = [
    ...roles,
    { role_key: "SELF_REG", role_name: "Self-Registration (Public)", field_count: (state.fieldsByRole.SELF_REG || []).length, user_count: "Public", is_virtual: true }
  ];
  host.innerHTML = allItems
    .map((r) => {
      const active = r.role_key === state.activeBuilderRole ? "active" : "";
      return `<div class="b-role-card ${active}" onclick="selectBuilderRole('${esc(r.role_key)}')">
        <div>
          <strong>${esc(r.role_name)}</strong>
          <span>${esc(r.role_key)} &bull; ${r.field_count || 0} fields${r.is_virtual ? "" : ` &bull; ${r.user_count || 0} users`}</span>
        </div>
        ${r.is_virtual ? "" : `<div class="b-field-actions" onclick="event.stopPropagation()">
          <button type="button" class="btn-icon" title="Edit User Type" onclick="openRoleModal('${esc(r.role_key)}')">&#9998;</button>
          <button type="button" class="btn-icon danger" title="Delete User Type" onclick="deleteRole('${esc(r.role_key)}', '${esc(r.role_name)}')">&times;</button>
        </div>`}
      </div>`;
    })
    .join("");
}

async function selectBuilderRole(roleKey) {
  state.activeBuilderRole = roleKey;
  renderBuilderRoles();
  await loadFieldsForRole(roleKey);
}

function renderBuilderFields() {
  const host = $("builder-fields-list");
  if (!host) return;
  const roleObj = state.roles.find((r) => r.role_key === state.activeBuilderRole);
  $("builder-role-title").textContent = roleObj ? `${roleObj.role_name} — Form Fields` : "Form Fields";

  const fields = state.fieldsByRole[state.activeBuilderRole] || [];
  if (!fields.length) {
    host.innerHTML = `<div class="muted-sm">No fields yet. Click "Add Field" to create one.</div>`;
    return;
  }

  host.innerHTML = fields
    .map((f, idx) => {
      const isReq = Number(f.is_required) === 1;
      const isVis = Number(f.is_enabled) === 1;
      return `<div class="b-field-row ${isVis ? "" : "disabled-field"}">
        <div class="b-field-left">
          <span class="order-num">#${idx + 1}</span>
          <div class="b-field-meta">
            <strong>${esc(f.label)}</strong>
            <span class="mono">${esc(f.field_key)} &bull; ${esc(f.field_type)}</span>
          </div>
        </div>
        <div class="b-field-actions">
          <button type="button" class="btn-icon" title="Move Up" ${idx === 0 ? "disabled" : ""} onclick="moveField(${idx}, -1)">&uarr;</button>
          <button type="button" class="btn-icon" title="Move Down" ${idx === fields.length - 1 ? "disabled" : ""} onclick="moveField(${idx}, 1)">&darr;</button>
          <button type="button" class="toggle-chip ${isReq ? "req-on" : ""}" onclick="quickToggleField(${f.id}, 'is_required', ${!isReq})">${isReq ? "Required" : "Optional"}</button>
          <button type="button" class="toggle-chip ${isVis ? "vis-on" : ""}" onclick="quickToggleField(${f.id}, 'is_enabled', ${!isVis})">${isVis ? "Visible" : "Hidden"}</button>
          <button type="button" class="btn-icon" title="Edit Field" onclick="openFieldModal(${f.id})">&#9998;</button>
          <button type="button" class="btn-icon danger" title="Delete Field" onclick="deleteField(${f.id}, '${esc(f.label)}')">&times;</button>
        </div>
      </div>`;
    })
    .join("");
}

async function moveField(index, direction) {
  const fields = [...(state.fieldsByRole[state.activeBuilderRole] || [])];
  const target = index + direction;
  if (target < 0 || target >= fields.length) return;
  [fields[index], fields[target]] = [fields[target], fields[index]];
  state.fieldsByRole[state.activeBuilderRole] = fields;
  renderBuilderFields();
  if (state.activeRegRole === state.activeBuilderRole) renderDynamicRegForm();

  try {
    await apiFetch(`/api/admin/roles/${encodeURIComponent(state.activeBuilderRole)}/fields/reorder`, {
      method: "POST",
      body: JSON.stringify({ ordered_ids: fields.map((f) => f.id) })
    });
    showToast("Field order updated.", "success");
  } catch (err) {
    showToast(err.message, "error");
    await loadFieldsForRole(state.activeBuilderRole);
  }
}

async function quickToggleField(fieldId, key, val) {
  try {
    await apiFetch(`/api/admin/fields/${fieldId}`, {
      method: "PUT",
      body: JSON.stringify({ [key]: val })
    });
    await loadFieldsForRole(state.activeBuilderRole);
    if (state.activeRegRole === state.activeBuilderRole) renderDynamicRegForm();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function deleteField(fieldId, label) {
  const ok = await openInAppDialog({
    title: "Delete Form Field",
    message: `Delete field "${label}"?`,
    confirmLabel: "Delete Field",
    danger: true
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/admin/fields/${fieldId}`, { method: "DELETE" });
    showToast(`Deleted field "${label}".`, "success");
    await loadFieldsForRole(state.activeBuilderRole);
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== MODALS ====================
function openRoleModal(roleKey = "") {
  const existing = roleKey ? state.roles.find((r) => r.role_key === roleKey) : null;
  $("role-edit-key").value = existing ? existing.role_key : "";
  $("role-modal-title").textContent = existing ? `Edit User Type (${existing.role_name})` : "Create New User Type";
  $("role-name-input").value = existing ? existing.role_name : "";
  $("role-desc-input").value = existing ? existing.description || "" : "";
  $("role-modal").classList.remove("hidden");
}

function closeRoleModal() {
  $("role-modal").classList.add("hidden");
}

async function handleSaveRole(e) {
  e.preventDefault();
  const editKey = $("role-edit-key").value;
  const roleName = $("role-name-input").value.trim();
  const description = $("role-desc-input").value.trim();
  if (!roleName) return;

  try {
    if (editKey) {
      await apiFetch(`/api/admin/roles/${encodeURIComponent(editKey)}`, {
        method: "PUT",
        body: JSON.stringify({ role_name: roleName, description })
      });
      showToast("User Type updated.", "success");
    } else {
      const res = await apiFetch("/api/admin/roles", {
        method: "POST",
        body: JSON.stringify({ role_name: roleName, description })
      });
      state.activeRegRole = res.role.role_key;
      state.activeBuilderRole = res.role.role_key;
      showToast(`Created User Type "${roleName}" with starter fields!`, "success");
    }
    closeRoleModal();
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function deleteRole(roleKey, roleName) {
  const ok = await openInAppDialog({
    title: "Delete User Type",
    message: `Delete User Type "${roleName}" and all its fields?`,
    confirmLabel: "Delete Type",
    danger: true
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/admin/roles/${encodeURIComponent(roleKey)}`, { method: "DELETE" });
    showToast(`Deleted "${roleName}".`, "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function toggleOptionsInput() {
  const isSelect = $("field-type-input").value === "select";
  $("field-options-wrap").classList.toggle("hidden", !isSelect);
}

function addConditionRuleRow(rule = {}) {
  const list = $("cond-rules-list");
  if (!list) return;
  const row = document.createElement("div");
  row.className = "cond-rule-row";
  const action = rule.action || "show";
  const mode = rule.input_mode || "select";
  const opts = Array.isArray(rule.options) ? rule.options.join(", ") : (rule.options || "");
  row.innerHTML = `
    <div class="cond-rule-top">
      <input type="text" class="cr-when" placeholder="When parent value = (e.g. Railway Staff)" value="${esc(rule.when || "")}" />
      <select class="cr-action">
        <option value="show" ${action === "show" ? "selected" : ""}>Show Field</option>
        <option value="hide" ${action === "hide" ? "selected" : ""}>Hide Field</option>
      </select>
      <select class="cr-mode">
        <option value="select" ${mode === "select" ? "selected" : ""}>Dropdown</option>
        <option value="firm_select" ${mode === "firm_select" ? "selected" : ""}>Firms Dropdown</option>
        <option value="text" ${mode === "text" ? "selected" : ""}>Text Box</option>
        <option value="number" ${mode === "number" ? "selected" : ""}>Number</option>
        <option value="date" ${mode === "date" ? "selected" : ""}>Date</option>
      </select>
      <button type="button" class="btn-icon danger" onclick="this.closest('.cond-rule-row').remove()">&times;</button>
    </div>
    <div class="cond-rule-bottom">
      <input type="text" class="cr-options" placeholder="Dropdown options (comma separated)" value="${esc(opts)}" />
      <input type="text" class="cr-placeholder" placeholder="Placeholder hint" value="${esc(rule.placeholder || "")}" />
    </div>
  `;
  list.appendChild(row);
}

function openFieldModal(fieldId = null) {
  const fields = state.fieldsByRole[state.activeBuilderRole] || [];
  const existing = fieldId ? fields.find((f) => f.id === fieldId) : null;
  $("field-edit-id").value = existing ? existing.id : "";
  $("field-modal-title").textContent = existing ? `Edit Field (${existing.label})` : "Add Registration Field";
  $("field-label-input").value = existing ? existing.label : "";
  $("field-type-input").value = existing ? existing.field_type : "text";
  syncCustomSelect($("field-type-input"));
  $("field-placeholder-input").value = existing ? existing.placeholder || "" : "";
  let opts = [];
  if (existing) {
    try { opts = JSON.parse(existing.options_json || "[]"); } catch { opts = []; }
  }
  $("field-options-input").value = opts.join(", ");
  $("field-required-input").checked = existing ? Number(existing.is_required) === 1 : false;
  $("field-enabled-input").checked = existing ? Number(existing.is_enabled) === 1 : true;

  // Populate Depends-On dropdown + conditional rules
  const depSel = $("field-depends-on");
  depSel.innerHTML = `<option value="">None (Always use default type above)</option>` +
    fields
      .filter((f) => !existing || f.field_key !== existing.field_key)
      .map((f) => `<option value="${esc(f.field_key)}">${esc(f.label)} (${esc(f.field_key)})</option>`)
      .join("");

  let rules = {};
  if (existing) {
    try { rules = JSON.parse(existing.rules_json || "{}"); } catch { rules = {}; }
  }
  depSel.value = rules.depends_on || "";
  syncCustomSelect(depSel);

  $("cond-rules-list").innerHTML = "";
  (rules.cases || []).forEach((c) => addConditionRuleRow(c));

  toggleOptionsInput();
  $("field-modal").classList.remove("hidden");
}

function closeFieldModal() {
  $("field-modal").classList.add("hidden");
}

async function handleSaveField(e) {
  e.preventDefault();
  const editId = $("field-edit-id").value;
  const dependsOn = $("field-depends-on").value;
  const cases = [];
  document.querySelectorAll("#cond-rules-list .cond-rule-row").forEach((row) => {
    const when = row.querySelector(".cr-when").value.trim();
    if (!when) return;
    const optsStr = row.querySelector(".cr-options").value;
    cases.push({
      when,
      action: row.querySelector(".cr-action").value,
      input_mode: row.querySelector(".cr-mode").value,
      options: optsStr.split(",").map((s) => s.trim()).filter(Boolean),
      placeholder: row.querySelector(".cr-placeholder").value.trim(),
      required: false
    });
  });

  const body = {
    label: $("field-label-input").value.trim(),
    field_type: $("field-type-input").value,
    placeholder: $("field-placeholder-input").value.trim(),
    options: $("field-options-input").value,
    is_required: $("field-required-input").checked,
    is_enabled: $("field-enabled-input").checked,
    rules: dependsOn ? { depends_on: dependsOn, cases } : {}
  };
  if (!body.label) return;

  try {
    if (editId) {
      await apiFetch(`/api/admin/fields/${editId}`, { method: "PUT", body: JSON.stringify(body) });
      showToast("Field updated.", "success");
    } else {
      await apiFetch(`/api/admin/roles/${encodeURIComponent(state.activeBuilderRole)}/fields`, {
        method: "POST",
        body: JSON.stringify(body)
      });
      showToast(`Added field "${body.label}".`, "success");
    }
    closeFieldModal();
    await loadFieldsForRole(state.activeBuilderRole);
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== AUTH HANDLERS ====================
async function handleSignIn(e) {
  e.preventDefault();
  const errEl = $("signin-error");
  errEl.classList.add("hidden");

  const username = $("login-username").value.trim();
  const password = $("login-password").value;
  if (!username || !password) {
    errEl.textContent = "Please enter both username and password.";
    errEl.classList.remove("hidden");
    return;
  }

  setLoading("signin-btn", true);
  try {
    const data = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });

    if ($("remember-me").checked) {
      localStorage.setItem(TOKEN_KEY, data.token);
      sessionStorage.removeItem(TOKEN_KEY);
    } else {
      sessionStorage.setItem(TOKEN_KEY, data.token);
      localStorage.removeItem(TOKEN_KEY);
    }

    showToast(`Welcome, ${data.user.full_name}!`, "success");
    showDashboard(data.user);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  } finally {
    setLoading("signin-btn", false);
  }
}

let selfRegFieldsCache = [];
let selfRegFirmsCache = [];
let selfRegApproversCache = [];
let selfRegShowApprover = true;
let selfRegApproverAdminMode = "none";

function getFirmsList() {
  return state.firms.length ? state.firms : selfRegFirmsCache;
}

function getApproversList() {
  if (state.users.length) {
    return state.users.filter((u) => {
      if (Number(u.is_active) !== 1) return false;
      if (u.role === "SUPERVISOR") return true;
      try { return !!JSON.parse(u.permissions_json || "{}").approve_requests; } catch { return false; }
    });
  }
  return selfRegApproversCache;
}

function buildFilteredApproverOptions(prefix) {
  const catEl = $(`${prefix}category`);
  const deptEl = $(`${prefix}department`);
  const catVal = (catEl ? getFieldValue(catEl) : "").toLowerCase();
  const deptVal = (deptEl ? getFieldValue(deptEl) : "").trim();

  const allApprovers = getApproversList();
  let filtered = [];

  if (catVal === "contractor") {
    if (deptVal) {
      const firmObj = getFirmsList().find((f) => f.firm_name.toLowerCase() === deptVal.toLowerCase() || String(f.id) === deptVal);
      if (firmObj) {
        filtered = allApprovers.filter((a) => Number(a.firm_id) === Number(firmObj.id));
      }
    }
  } else if (catVal === "railway staff" || catVal === "officer") {
    if (deptVal) {
      const railApprovers = allApprovers.filter((a) => !a.firm_id);
      filtered = railApprovers.filter((a) => String(a.department || "").toLowerCase().includes(deptVal.toLowerCase()));
    }
  }

  const adminMode = selfRegApproverAdminMode || "none";
  const adminOpt = `<option value="ADMIN">Depot Command (Super Admin)</option>`;

  let placeholder = "Select Approver";
  if (!catVal) placeholder = "Select Category first";
  else if (!deptVal && (catVal === "contractor" || catVal === "railway staff" || catVal === "officer")) {
    placeholder = catVal === "contractor" ? "Select Firm first" : "Select Department first";
  }

  let html = `<option value="">${placeholder}</option>`;
  if (adminMode === "top") html += adminOpt;
  filtered.forEach((a) => {
    const tag = a.firm_id ? "Firm Senior" : (a.designation || "Supervisor");
    html += `<option value="${esc(a.id)}">${esc(a.full_name)} (${esc(tag)})</option>`;
  });
  if (adminMode === "bottom") html += adminOpt;
  return html;
}

async function loadSelfRegConfig() {
  try {
    const res = await apiFetch("/api/public/self-reg-config");
    const s = res.settings || {};
    selfRegFieldsCache = res.fields || [];
    selfRegFirmsCache = res.firms || [];
    selfRegApproversCache = res.approvers || res.supervisors || [];
    selfRegShowApprover = s.self_reg_show_supervisor !== false;
    selfRegApproverAdminMode = s.self_reg_approver_admin_mode || "none";

    if ($("sr-title")) $("sr-title").textContent = s.self_reg_title || "Register Vehicle";
    if ($("sr-subtitle")) $("sr-subtitle").textContent = s.self_reg_subtitle || "";

    const enabled = s.self_reg_enabled !== false;
    if ($("sr-disabled-banner")) $("sr-disabled-banner").classList.toggle("hidden", enabled);
    if ($("signup-form")) $("signup-form").classList.toggle("hidden", !enabled);

    renderSelfRegFormFields();
    enhanceAllSelects(document);
  } catch {
    // fallback
  }
}

function renderSelfRegFormFields() {
  const grid = $("sr-fields-grid");
  if (!grid) return;
  const visibleFields = selfRegFieldsCache.filter((f) => selfRegShowApprover || f.field_type !== "approver");
  if (!visibleFields.length) {
    grid.innerHTML = `<div class="muted-sm full-span">No fields configured.</div>`;
    return;
  }

  grid.innerHTML = visibleFields
    .map((f, idx) => {
      const reqStar = Number(f.is_required) === 1 ? " *" : "";
      const reqAttr = Number(f.is_required) === 1 ? "required" : "";
      const id = `sr_dyn_${f.field_key}`;
      const isOddLast = (visibleFields.length % 2 === 1) && (idx === visibleFields.length - 1);
      const spanClass = (f.field_type === "textarea" || isOddLast) ? "full-span" : "";
      let opts = [];
      try { opts = JSON.parse(f.options_json || "[]"); } catch { opts = []; }

      let controlHtml = "";
      if (f.field_type === "select" || f.field_type === "firm_select" || f.field_type === "approver") {
        controlHtml = buildDynamicControlHtml(f, null, null, null, null, "sr_dyn_");
      } else if (f.field_type === "aadhaar") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="text" maxlength="12" inputmode="numeric"
            placeholder="${esc(f.placeholder || "12-digit Aadhaar")}"
            oninput="handleAadhaarLive(this)" ${reqAttr} />
          <span class="aadhaar-status-icon hidden" id="${esc(id)}_icon"></span>
        </div>`;
      } else if (f.field_type === "photo") {
        controlHtml = buildPhotoControlHtml(id, f, reqAttr);
      } else if (f.field_type === "vehicle_no") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" class="mono uppercase" type="text"
            placeholder="${esc(f.placeholder || "UP78AB1234")}"
            oninput="this.value=this.value.replace(/\\s+/g,'').toUpperCase()" ${reqAttr} />
        </div>`;
      } else if (f.field_type === "tel") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="tel" maxlength="10" inputmode="numeric"
            placeholder="${esc(f.placeholder || "10-digit mobile")}"
            oninput="this.value=this.value.replace(/\\D/g,'').slice(0,10)" ${reqAttr} />
        </div>`;
      } else if (f.field_type === "password") {
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="password"
            placeholder="${esc(f.placeholder || "Minimum 4 characters")}" ${reqAttr} />
          <button type="button" class="eye-btn" onclick="togglePassword('${esc(id)}', this)" aria-label="Show password">
            <svg class="eye-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <svg class="eye-closed hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
          </button>
        </div>`;
      } else {
        const inputType = ["number", "date"].includes(f.field_type) ? f.field_type : "text";
        controlHtml = `<div class="input-wrap no-icon">
          <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="${inputType}"
            placeholder="${esc(f.placeholder)}" ${reqAttr} />
        </div>`;
      }

      return `<div class="field ${spanClass}" id="sr_wrap_${esc(f.field_key)}">
        <label for="${esc(id)}">${esc(f.label)}${reqStar}</label>
        <div class="dyn-control-host">${controlHtml}</div>
      </div>`;
    })
    .join("");

  enhanceAllSelects(grid);
  grid.querySelectorAll("input, select, textarea").forEach((inp) => {
    inp.addEventListener("change", applySelfRegConditionalRules);
    if (inp.tagName !== "SELECT") inp.addEventListener("input", applySelfRegConditionalRules);
  });
  applySelfRegConditionalRules();
}

function applySelfRegConditionalRules() {
  for (const f of selfRegFieldsCache) {
    if (f.field_type === "approver") {
      const apSel = $(`sr_dyn_${f.field_key}`);
      if (apSel) {
        const prev = apSel.value;
        apSel.innerHTML = buildFilteredApproverOptions("sr_dyn_");
        if (prev) apSel.value = prev;
        syncCustomSelect(apSel);
      }
    }

    let rules = {};
    try { rules = JSON.parse(f.rules_json || "{}"); } catch { rules = {}; }
    if (!rules.depends_on || !Array.isArray(rules.cases) || !rules.cases.length) continue;

    const wrap = $(`sr_wrap_${f.field_key}`);
    const parentEl = $(`sr_dyn_${rules.depends_on}`);
    if (!wrap || !parentEl) continue;

    const parentVal = getFieldValue(parentEl).toLowerCase();
    const matched = rules.cases.find((c) => String(c.when || "").trim().toLowerCase() === parentVal);

    if (matched && matched.action === "hide") {
      wrap.classList.add("hidden");
      const cur = $(`sr_dyn_${f.field_key}`);
      if (cur) cur.value = "";
      continue;
    }

    wrap.classList.remove("hidden");
    const host = wrap.querySelector(".dyn-control-host");
    if (!host) continue;

    const targetSig = matched
      ? `${matched.input_mode}|${(matched.options || []).join(",")}|${matched.placeholder || ""}`
      : `DEFAULT|${f.field_type}`;

    if (wrap.dataset.condSig === targetSig) continue;
    wrap.dataset.condSig = targetSig;

    const id = `sr_dyn_${f.field_key}`;
    const mode = matched ? matched.input_mode : f.field_type;
    const opts = matched ? (matched.options || []) : (() => { try { return JSON.parse(f.options_json || "[]"); } catch { return []; } })();
    const ph = matched ? (matched.placeholder || "") : (f.placeholder || "");

    if (mode === "select") {
      host.innerHTML = `<div class="input-wrap no-icon">
        <select id="${esc(id)}" data-field-key="${esc(f.field_key)}">
          <option value="">Select ${esc(f.label)}</option>
          ${opts.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
        </select>
      </div>`;
    } else if (mode === "firm_select") {
      const firms = getFirmsList();
      host.innerHTML = `<div class="input-wrap no-icon">
        <select id="${esc(id)}" data-field-key="${esc(f.field_key)}">
          <option value="">Select Contractor Firm</option>
          ${firms.map((fm) => `<option value="${esc(fm.firm_name)}">${esc(fm.firm_name)}</option>`).join("")}
        </select>
      </div>`;
    } else {
      const inputType = ["number", "date"].includes(mode) ? mode : "text";
      host.innerHTML = `<div class="input-wrap no-icon">
        <input id="${esc(id)}" data-field-key="${esc(f.field_key)}" type="${inputType}" placeholder="${esc(ph)}" />
      </div>`;
    }

    const oldOther = wrap.querySelector(".cselect-other-wrap");
    if (oldOther) oldOther.remove();
    enhanceAllSelects(host);
    host.querySelectorAll("input, select, textarea").forEach((inp) => {
      inp.addEventListener("change", applySelfRegConditionalRules);
    });
  }
}

async function handleSignUp(e) {
  e.preventDefault();
  const errEl = $("signup-error");
  const okEl = $("signup-success");
  errEl.classList.add("hidden");
  okEl.classList.add("hidden");

  const dataPayload = {};
  for (const f of selfRegFieldsCache) {
    const wrap = $(`sr_wrap_${f.field_key}`);
    if (wrap && wrap.classList.contains("hidden")) continue;
    const el = $(`sr_dyn_${f.field_key}`);
    if (!el) continue;
    const val = getFieldValue(el);
    if (Number(f.is_required) === 1 && !val) {
      errEl.textContent = `${f.label} is required.`;
      errEl.classList.remove("hidden");
      el.focus();
      return;
    }
    if (f.field_type === "aadhaar" && val && !verifyAadhaarClient(val).valid) {
      errEl.textContent = `Please enter a valid 12-digit ${f.label}.`;
      errEl.classList.remove("hidden");
      el.focus();
      return;
    }
    dataPayload[f.field_key] = val;
  }

  setLoading("signup-btn", true);
  try {
    const data = await apiFetch("/api/auth/self-register", {
      method: "POST",
      body: JSON.stringify({
        data: dataPayload,
        supervisor_id: $("reg-supervisor")?.value || null
      })
    });
    okEl.innerHTML = `<strong>${data.request_code}</strong> &mdash; ${data.message}`;
    okEl.classList.remove("hidden");
    renderSelfRegFormFields();
    showToast(`Request ${data.request_code} submitted!`, "success");
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove("hidden");
  } finally {
    setLoading("signup-btn", false);
  }
}

async function handleCheckStatus(e) {
  e.preventDefault();
  const q = $("status-query").value.trim();
  const resEl = $("status-result");
  resEl.classList.remove("hidden");
  resEl.textContent = "Checking...";
  try {
    const data = await apiFetch(`/api/auth/self-register/status?q=${encodeURIComponent(q)}`);
    const r = data.request;
    resEl.innerHTML = `<strong>${r.request_code}</strong> (${r.vehicle_no}) &bull; Status: <strong>${r.status}</strong>`;
  } catch (err) {
    resEl.textContent = err.message;
  }
}

function handleLogout() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  $("signin-form").reset();
  showAuth();
  showToast("Signed out safely.", "success");
}

// ==================== CONTROL PANEL ROLES GRID & FIELD BUILDER ====================
function renderBuilderRolesGrid() {
  const host = $("builder-roles-grid");
  if (!host) return;
  const roles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
  if (!roles.length) {
    host.innerHTML = `<div class="muted-sm">No user types created yet.</div>`;
    return;
  }
  host.innerHTML = roles
    .map((r) => `<div class="cp-role-card">
      <div>
        <div class="cp-role-top">
          <div>
            <strong>${esc(r.role_name)}</strong>
            <span class="mono">${esc(r.role_key)}</span>
          </div>
          <div class="b-field-actions">
            <button type="button" class="btn-icon" title="Edit User Type" onclick="openRoleModal('${esc(r.role_key)}')">&#9998;</button>
            <button type="button" class="btn-icon danger" title="Delete User Type" onclick="deleteRole('${esc(r.role_key)}', '${esc(r.role_name)}')">&times;</button>
          </div>
        </div>
        <p class="cp-role-desc" style="margin-top:0.55rem;">${esc(r.description || "Custom depot user type")}</p>
      </div>
      <div class="cp-role-foot">
        <span class="muted-sm">${r.field_count || 0} fields &bull; ${r.user_count || 0} users</span>
        <button type="button" class="btn-ghost-sm" onclick="openRoleFieldsFromGrid('${esc(r.role_key)}')">Edit Fields &rarr;</button>
      </div>
    </div>`)
    .join("");
}

function openRoleFieldsFromGrid(roleKey) {
  state.activeBuilderRole = roleKey;
  switchControlPanelTab("fields");
  renderBuilderRoles();
  loadFieldsForRole(roleKey);
}

// ==================== CUSTOM ANIMATED DROPDOWNS ====================
function enhanceAllSelects(root = document) {
  const selects = root.querySelectorAll("select");
  selects.forEach((sel) => {
    if (sel.dataset.enhanced === "1") {
      syncCustomSelect(sel);
      return;
    }
    sel.dataset.enhanced = "1";
    const wrap = sel.parentElement;
    const hasIcon = wrap && wrap.querySelector(".input-icon") !== null;
    if (wrap && hasIcon) wrap.classList.add("has-icon");

    const box = document.createElement("div");
    box.className = "cselect";

    sel.classList.add("cselect-native");
    sel.parentNode.insertBefore(box, sel);
    box.appendChild(sel);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "cselect-trigger";
    trigger.innerHTML = `<span class="cselect-val"></span>
      <svg class="cselect-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="6 9 12 15 18 9"/></svg>`;

    const menu = document.createElement("div");
    menu.className = "cselect-menu";

    box.appendChild(trigger);
    box.appendChild(menu);

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = box.classList.contains("open");
      document.querySelectorAll(".cselect.open").forEach((el) => el.classList.remove("open"));
      if (!wasOpen) box.classList.add("open");
    });

    if (sel.id) {
      const lbl = root.querySelector(`label[for="${sel.id}"]`) || document.querySelector(`label[for="${sel.id}"]`);
      if (lbl && lbl.dataset.cselectBound !== "1") {
        lbl.dataset.cselectBound = "1";
        lbl.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          trigger.click();
        });
      }
    }

    sel.addEventListener("change", () => syncCustomSelect(sel));
    syncCustomSelect(sel);
  });
}

function syncCustomSelect(sel) {
  const box = sel.closest(".cselect");
  if (!box) return;
  const valSpan = box.querySelector(".cselect-val");
  const menu = box.querySelector(".cselect-menu");
  const selectedOpt = sel.options[sel.selectedIndex];

  if (selectedOpt) {
    valSpan.textContent = selectedOpt.textContent;
    valSpan.classList.toggle("placeholder", selectedOpt.value === "");
  }

  menu.innerHTML = "";
  Array.from(sel.options).forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cselect-opt${idx === sel.selectedIndex ? " selected" : ""}`;
    btn.innerHTML = `<span>${esc(opt.textContent)}</span>${
      idx === sel.selectedIndex
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg>`
        : ""
    }`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      sel.selectedIndex = idx;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      box.classList.remove("open");
    });
    menu.appendChild(btn);
  });

  // Auto "Other" custom text input box placed cleanly below .input-wrap inside .field
  const fieldContainer = box.closest(".field") || box.parentElement;
  if (fieldContainer) {
    let otherWrap = fieldContainer.querySelector(".cselect-other-wrap");
    const isOther = selectedOpt && /^(other|others)$/i.test(selectedOpt.value.trim() || selectedOpt.textContent.trim());
    if (isOther) {
      if (!otherWrap) {
        otherWrap = document.createElement("div");
        otherWrap.className = "cselect-other-wrap";
        otherWrap.innerHTML = `<input type="text" class="cselect-other-input" placeholder="Please specify other..." />`;
        fieldContainer.appendChild(otherWrap);
      }
      otherWrap.classList.remove("hidden");
    } else if (otherWrap) {
      otherWrap.classList.add("hidden");
    }
  }
}

document.addEventListener("click", () => {
  document.querySelectorAll(".cselect.open").forEach((el) => el.classList.remove("open"));
});

// ==================== PHOTO CAPTURE (CAMERA + FLASH + BROWSE) ====================
const camState = {
  targetInputId: null,
  stream: null,
  facingMode: "environment",
  flashOn: false
};

function getPhotoPlaceholderSvg(fieldKey = "", label = "") {
  const hint = `${fieldKey} ${label}`;
  if (/rider|user|staff|person/i.test(hint)) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
  }
  if (/vehicle|bike|car/i.test(hint)) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M15 6h-4l-2 5H4.5"/><path d="M8 17.5h7l2.5-6.5H13l-1.5-5"/><path d="M15 6l2 2"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
}

function buildPhotoControlHtml(id, f, reqAttr = "") {
  const placeholderSvg = getPhotoPlaceholderSvg(f.field_key, f.label);
  const safeId = esc(id);
  const safeLabel = esc(f.label);
  const safeHint = esc(`${f.field_key || ""} ${f.label || ""}`);
  return `<div class="photo-field-card" id="${safeId}_card">
    <input id="${safeId}" data-field-key="${esc(f.field_key)}" type="hidden" ${reqAttr} />
    <input id="${safeId}_file" type="file" accept="image/*" class="hidden" onchange="handlePhotoFileSelect(this, '${safeId}')" />
    <div class="photo-thumb-wrap">
      <div class="photo-thumb" id="${safeId}_thumb" data-hint="${safeHint}" title="Click to preview">${placeholderSvg}</div>
      <button type="button" class="photo-thumb-clear hidden" id="${safeId}_clear" onclick="clearPhotoField('${safeId}')" title="Remove photo" aria-label="Remove photo">&times;</button>
    </div>
    <div class="photo-actions">
      <button type="button" class="btn-photo cam" onclick="openCameraModal('${safeId}', '${safeLabel}')" title="Take live photo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
        <span>Live</span>
      </button>
      <button type="button" class="btn-photo browse" onclick="document.getElementById('${safeId}_file').click()" title="Browse from device">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
        <span>Browse</span>
      </button>
    </div>
  </div>`;
}

function openPhotoLightbox(src, title = "Photo Preview") {
  if (!src) return;
  const img = $("photo-lightbox-img");
  const ttl = $("photo-lightbox-title");
  if (img) img.src = src;
  if (ttl) ttl.textContent = title || "Photo Preview";
  $("photo-lightbox-modal")?.classList.remove("hidden");
}

function closePhotoLightbox() {
  $("photo-lightbox-modal")?.classList.add("hidden");
  if ($("photo-lightbox-img")) $("photo-lightbox-img").src = "";
}

function setPhotoFieldValue(inputId, dataUrl) {
  const input = $(inputId);
  const thumb = $(`${inputId}_thumb`);
  const card = $(`${inputId}_card`);
  const clearBtn = $(`${inputId}_clear`);
  if (!input || !thumb || !card) return;

  input.value = dataUrl || "";
  if (dataUrl) {
    thumb.innerHTML = `<img src="${dataUrl}" alt="Photo preview" />`;
    thumb.onclick = () => openPhotoLightbox(dataUrl, thumb.dataset.hint || "Photo Preview");
    card.classList.add("has-photo");
    if (clearBtn) clearBtn.classList.remove("hidden");
  } else {
    thumb.innerHTML = getPhotoPlaceholderSvg(thumb.dataset.hint || "", "");
    thumb.onclick = null;
    card.classList.remove("has-photo");
    if (clearBtn) clearBtn.classList.add("hidden");
  }
}

function clearPhotoField(inputId) {
  setPhotoFieldValue(inputId, "");
  const fileEl = $(`${inputId}_file`);
  if (fileEl) fileEl.value = "";
}

function compressImageSource(imgEl, maxDim = 520, quality = 0.76) {
  const canvas = document.createElement("canvas");
  let w = imgEl.videoWidth || imgEl.naturalWidth || imgEl.width;
  let h = imgEl.videoHeight || imgEl.naturalHeight || imgEl.height;
  if (w > maxDim || h > maxDim) {
    if (w > h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(imgEl, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}

function handlePhotoFileSelect(fileInput, targetInputId) {
  const file = fileInput.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const compressed = compressImageSource(img);
      setPhotoFieldValue(targetInputId, compressed);
      showToast("Photo attached.", "success");
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

async function openCameraModal(targetInputId, label = "Capture Photo") {
  camState.targetInputId = targetInputId;
  camState.flashOn = false;
  camState.torchSupported = false;
  camState.facingMode = /rider|user|staff|person/i.test(`${targetInputId} ${label}`) ? "user" : "environment";
  $("cam-modal-title").textContent = label;
  updateFlashUI(false);
  $("camera-modal").classList.remove("hidden");
  await startCameraStream();
}

async function startCameraStream() {
  stopCameraStream();
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("Camera API is not available in this browser.", "error");
    return;
  }
  try {
    camState.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: camState.facingMode }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false
    });
    const video = $("cam-video");
    video.srcObject = camState.stream;
    await video.play();
    const track = camState.stream.getVideoTracks()?.[0];
    const caps = track?.getCapabilities ? track.getCapabilities() : {};
    camState.torchSupported = !!caps.torch;
  } catch (err) {
    showToast("Could not access camera: " + err.message, "error");
  }
}

function stopCameraStream() {
  if (camState.stream) {
    camState.stream.getTracks().forEach((t) => t.stop());
    camState.stream = null;
  }
  camState.torchSupported = false;
  $("cam-screen-light")?.classList.add("hidden");
}

function closeCameraModal() {
  stopCameraStream();
  updateFlashUI(false);
  $("camera-modal").classList.add("hidden");
}

function updateFlashUI(on, pillText = "FLASH ON") {
  camState.flashOn = on;
  const btn = $("cam-flash-btn");
  const lbl = $("cam-flash-lbl");
  const pill = $("cam-flash-pill");
  const screenLight = $("cam-screen-light");
  if (btn) btn.classList.toggle("flash-on", on);
  if (lbl) lbl.textContent = on ? (pillText === "SCREEN LIGHT" ? "Light On" : "Flash On") : "Flash Off";
  if (pill) {
    pill.textContent = pillText;
    pill.classList.toggle("hidden", !on);
  }
  if (screenLight && !on) screenLight.classList.add("hidden");
}

async function toggleCameraFlash() {
  const track = camState.stream?.getVideoTracks()?.[0];
  if (!track) return;
  const next = !camState.flashOn;
  if (camState.torchSupported) {
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      updateFlashUI(next, "FLASH ON");
      return;
    } catch {
      // Fall through to screen fill-light fallback if device rejects torch constraint
    }
  }
  const screenLight = $("cam-screen-light");
  if (screenLight) screenLight.classList.toggle("hidden", !next);
  updateFlashUI(next, "SCREEN LIGHT");
  if (next) showToast("Device LED flash unavailable — Screen Fill-Light ON", "success");
}

async function switchCameraFacing() {
  camState.facingMode = camState.facingMode === "environment" ? "user" : "environment";
  updateFlashUI(false);
  await startCameraStream();
}

function captureCameraPhoto() {
  const video = $("cam-video");
  if (!video || !video.videoWidth) {
    showToast("Camera feed not ready yet.", "error");
    return;
  }
  const dataUrl = compressImageSource(video);
  setPhotoFieldValue(camState.targetInputId, dataUrl);
  closeCameraModal();
  showToast("Photo captured!", "success");
}

async function loadPublicDigitalPass(vehNo) {
  $("auth-view")?.classList.add("hidden");
  $("app-view")?.classList.add("hidden");
  $("public-pass-view")?.classList.remove("hidden");
  const host = $("public-pass-card-host");
  if (!host) return;
  host.innerHTML = `<div class="glass-panel" style="padding:2rem;text-align:center;">Loading Digital Pass...</div>`;

  try {
    const res = await apiFetch(`/api/public/pass?v=${encodeURIComponent(vehNo)}`);
    const p = res.pass || {};
    const statusCls = p.pass_status === "ACTIVE" ? "rider" : "admin";
    const insideCls = p.inside_status === "INSIDE DEPOT" ? "rider" : "";

    const rows = [];
    if (p.vehicle_type) rows.push(["Type / Model", `${p.vehicle_type}${p.vehicle_model ? ` • ${p.vehicle_model}` : ""}`]);
    if (p.category) rows.push(["Category", p.category]);
    if (p.dept) rows.push(["Dept / Firm", p.dept]);
    if (p.designation) rows.push(["Designation", p.designation]);
    if (p.mobile) rows.push(["Mobile", p.mobile]);
    if (p.dl_no) rows.push(["DL No", p.dl_no]);
    if (p.aadhaar_no) rows.push(["Aadhaar", p.aadhaar_no]);
    if (p.entry_time) rows.push(["Last Entry (IST)", formatIST(p.entry_time)]);

    host.innerHTML = `
      <div class="glass-panel pub-pass-card">
        <div class="pub-pass-head">
          <div>
            <div class="pub-pass-org">NCRVS &bull; KANPUR DEPOT</div>
            <div class="muted-sm">VERIFIED DIGITAL VEHICLE GATE PASS</div>
          </div>
          ${p.pass_status ? `<span class="u-role-tag ${statusCls}">${esc(p.pass_status)}</span>` : ""}
        </div>

        <div class="pub-pass-media">
          ${p.rider_photo ? `<div class="pub-photo-box" onclick="openPhotoLightbox('${esc(p.rider_photo)}', '${esc(p.full_name || "Rider")} - Rider Photo')">
            <img src="${esc(p.rider_photo)}" alt="Rider" /><span>Rider Photo</span>
          </div>` : ""}
          ${p.vehicle_photo ? `<div class="pub-photo-box" onclick="openPhotoLightbox('${esc(p.vehicle_photo)}', '${esc(p.vehicle_no)} - Vehicle Photo')">
            <img src="${esc(p.vehicle_photo)}" alt="Vehicle" /><span>Vehicle Photo</span>
          </div>` : ""}
        </div>

        <div class="pub-pass-hero">
          <div class="pub-veh-pill mono">${esc(p.vehicle_no || vehNo)}</div>
          ${p.full_name ? `<h3>${esc(p.full_name)}</h3>` : ""}
          ${p.inside_status ? `<span class="u-role-tag ${insideCls}">${esc(p.inside_status)}</span>` : ""}
        </div>

        ${rows.length ? `<div class="pub-pass-grid">${rows.map(([k, v]) => `
          <div class="pub-pass-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>
        `).join("")}</div>` : ""}

        <div style="margin-top:1.1rem;text-align:center;">
          <button type="button" class="btn-ghost-sm" onclick="closePublicPassView()">Open NCRVS Portal</button>
        </div>
      </div>
    `;
  } catch (err) {
    host.innerHTML = `<div class="glass-panel pub-pass-card" style="text-align:center;">
      <div class="alert-error" style="margin-bottom:1rem;">${esc(err.message)}</div>
      <button type="button" class="btn-ghost-sm" onclick="closePublicPassView()">Open NCRVS Portal</button>
    </div>`;
  }
}

function closePublicPassView() {
  $("public-pass-view")?.classList.add("hidden");
  const u = new URL(window.location.href);
  u.searchParams.delete("pass");
  window.history.replaceState({}, "", u.toString());
  init();
}

function setupReaderSignIn() {
  if (sessionStorage.getItem(readerKeyName)) return;
  $("reader-access").classList.remove("hidden");
  $("signin-btn").disabled = true;
  $("reader-shortcut").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 4096) throw new Error();
      const text = await file.text();
      const match = text.match(/^URL=(.+)$/mi);
      const url = new URL(match[1].trim());
      if (url.origin !== location.origin || url.pathname !== location.pathname ||
          !/^#reader=[A-Za-z0-9_-]{43}$/.test(url.hash)) throw new Error();
      sessionStorage.setItem(readerKeyName, url.hash.slice(8));
      $("reader-access").classList.add("hidden");
      $("signin-btn").disabled = false;
      $("login-username").focus();
    } catch {
      $("reader-access-message").textContent = "Choose the original NCRVS read-only .url file provided in the chat.";
    }
  });
}

async function init() {
  if (location.hash !== "#print-studio") setupReaderSignIn();
  if (location.hash === "#print-studio") {
    const studio = $("tab-stickers");
    document.body.append(studio);
    studio.classList.remove("hidden");
    studio.classList.add("studio-demo");
    $("auth-view").classList.add("hidden");
    studio.querySelector(".section-header p").textContent += " · Sample vehicles";
    studio.querySelectorAll('[onclick="saveStickerPolicy()"]').forEach(button => { button.hidden = true; });
    stickerVehiclesCache = Array.from({ length: 10 }, (_, i) => ({
      vehicle_no: "DEMO" + String(i + 1).padStart(4, "0"), full_name: "Sample rider " + (i + 1),
      vehicle_id: i + 1, user_id: i + 1, dept: "Kanpur Depot", vehicle_type: "2W",
      category: i < 5 ? "Railway Staff" : "Contractor", pass_status: "ACTIVE",
      qr_payload: "NCRVS:DEMO:" + (i + 1)
    }));
    selectedStickerVehNos = new Set(stickerVehiclesCache.map(item => item.vehicle_no));
    $("stk-cat-filter").innerHTML += '<option>Railway Staff</option><option>Contractor</option>';
    renderStickerVehiclePicker();
    switchStickerStudioMode("thermal");
    return;
  }
  if (localStorage.getItem("ncrvs_sidebar_collapsed") === "1" && $("app-layout")) {
    $("app-layout").classList.add("collapsed");
  }
  enhanceAllSelects(document);
  checkApiHealth();

  const passParam = new URLSearchParams(window.location.search).get("pass");
  if (passParam) {
    await loadPublicDigitalPass(passParam);
    return;
  }

  const token = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  if (token) {
    try {
      const data = await apiFetch("/api/auth/me");
      showDashboard(data.user);
      return;
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
    }
  }
  showAuth();
}

// ==================== APPROVALS QUEUE ====================
let approvalsFilter = "PENDING";
let approvalsCache = [];

function setApprovalsFilter(status) {
  approvalsFilter = status;
  document.querySelectorAll("#approvals-filter-pills .role-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.ap === status);
  });
  renderApprovalsList();
}

async function loadApprovals() {
  try {
    const res = await apiFetch("/api/approvals?status=ALL");
    approvalsCache = res.requests || [];
    const pendingCount = approvalsCache.filter((r) => r.status === "PENDING").length;
    if ($("sb-approvals-pill")) $("sb-approvals-pill").textContent = pendingCount;
    renderApprovalsList();
  } catch (err) {
    // User might not have approval rights
  }
}

function renderApprovalsList() {
  const host = $("approvals-list");
  if (!host) return;
  const filtered = approvalsCache.filter((r) => approvalsFilter === "ALL" || r.status === approvalsFilter);
  if (!filtered.length) {
    host.className = "";
    host.innerHTML = `<div class="glass-panel muted-sm">No ${approvalsFilter === "ALL" ? "" : approvalsFilter.toLowerCase() + " "}registration requests found.</div>`;
    return;
  }

  host.className = "dir-cards-grid";
  host.innerHTML = filtered
    .map((r) => {
      let extra = {};
      try { extra = JSON.parse(r.extra_data_json || "{}"); } catch { extra = {}; }
      const statusCls = r.status === "APPROVED" ? "rider" : r.status === "REJECTED" ? "admin" : "";
      const forwardLabel = r.approver_name
        ? `${r.approver_name}${r.approver_designation ? ` (${r.approver_designation})` : ""}`
        : "Depot Command (Super Admin)";

      const avatarHtml = extra.rider_photo
        ? `<img src="${esc(extra.rider_photo)}" alt="${esc(r.full_name)}" class="u-avatar-img" onclick="openPhotoLightbox('${esc(extra.rider_photo)}', '${esc(r.full_name)} - Rider Photo')" />`
        : esc(r.full_name.charAt(0).toUpperCase());

      const photoStrip = (extra.rider_photo || extra.vehicle_photo)
        ? `<div class="ap-photo-strip">
            ${extra.rider_photo ? `<button type="button" class="ap-photo-chip" onclick="openPhotoLightbox('${esc(extra.rider_photo)}', '${esc(r.full_name)} - Rider Photo')">
              <img src="${esc(extra.rider_photo)}" alt="Rider" /><span>Rider Photo</span>
            </button>` : ""}
            ${extra.vehicle_photo ? `<button type="button" class="ap-photo-chip" onclick="openPhotoLightbox('${esc(extra.vehicle_photo)}', '${esc(r.vehicle_no)} - Vehicle Photo')">
              <img src="${esc(extra.vehicle_photo)}" alt="Vehicle" /><span>Vehicle Photo</span>
            </button>` : ""}
          </div>`
        : "";

      return `<article class="u-card">
        <div>
          <div class="u-card-head">
            <div class="u-card-identity">
              <div class="u-card-avatar">${avatarHtml}</div>
              <div class="u-card-title">
                <h4>${esc(r.full_name)}</h4>
                <span class="mono">${esc(r.request_code)} &bull; ${esc(r.vehicle_no)}</span>
              </div>
            </div>
            <span class="u-role-tag ${statusCls}">${esc(r.status)}</span>
          </div>

          <div class="u-card-meta">
            <div class="u-meta-item" title="Category &amp; Designation">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>
              <span>${esc(extra.category || "Staff")}${r.designation ? ` &bull; ${esc(r.designation)}` : ""}</span>
            </div>
            <div class="u-meta-item" title="Mobile">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <span class="mono">${esc(r.mobile || "—")}</span>
            </div>
            <div class="u-meta-item" title="Department / Firm">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/></svg>
              <span>${esc(r.linked_firm_name || r.department || "—")}</span>
            </div>
            <div class="u-meta-item" title="Forwarded To">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>To: ${esc(forwardLabel)}</span>
            </div>
          </div>
          ${photoStrip}
          ${r.remarks ? `<div class="muted-sm" style="padding:0 1.2rem 0.75rem;">Remarks: ${esc(r.remarks)}</div>` : ""}
        </div>

        ${r.status === "PENDING" ? `<div class="u-card-footer" style="grid-template-columns:1fr 1fr;">
          <button type="button" class="u-act-btn perms" onclick="reviewApproval(${r.id}, 'APPROVE')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>
            Approve
          </button>
          <button type="button" class="u-act-btn danger" onclick="reviewApproval(${r.id}, 'REJECT')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            Reject
          </button>
        </div>` : ""}
      </article>`;
    })
    .join("");
}

async function reviewApproval(reqId, action) {
  let remarks = "";
  if (action === "REJECT") {
    const res = await openInAppDialog({
      title: "Reject Registration Request",
      message: "Enter an optional reason for rejection:",
      confirmLabel: "Reject Request",
      danger: true,
      withInput: true,
      placeholder: "e.g. Unclear vehicle photo or invalid details"
    });
    if (res === null) return;
    remarks = res;
  }
  try {
    await apiFetch(`/api/approvals/${reqId}/review`, {
      method: "POST",
      body: JSON.stringify({ action, remarks })
    });
    showToast(action === "APPROVE" ? "Request approved & user activated!" : "Request rejected.", "success");
    await loadApprovals();
    if (state.user?.role === "SUPER_ADMIN") await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== REPORTS & LOGS + PREMIUM EXCELJS EXPORT ====================
let activeReportTab = "gate";
let gateLogsCache = [];
let auditLogsCache = [];
let directoryReportCache = [];
let approvalsReportCache = [];
let reportExportSettings = {
  export_include_user: true,
  export_include_datetime: true,
  export_filename_template: "NCRVS_{report}_{date}_{time}",
  export_aadhaar_format: "masked",
  export_selected_fields: []
};

const EXPORT_FIELD_CATALOG = [
  { key: "user_id", label: "User ID" },
  { key: "full_name", label: "Full Name" },
  { key: "username", label: "Username" },
  { key: "role", label: "Role" },
  { key: "mobile", label: "Mobile" },
  { key: "designation", label: "Designation" },
  { key: "firm_or_dept", label: "Dept / Firm" },
  { key: "is_active", label: "User Status" },
  { key: "vehicle_no", label: "Vehicle No" },
  { key: "vehicle_type", label: "Vehicle Type" },
  { key: "vehicle_model", label: "Vehicle Model" },
  { key: "category", label: "Category" },
  { key: "dl_no", label: "DL No" },
  { key: "pass_status", label: "Pass Status" },
  { key: "is_primary", label: "Primary / Extra" },
  { key: "has_vehicle_photo", label: "Vehicle Photo" },
  { key: "aadhaar_no", label: "Aadhaar Number" },
  { key: "rider_photo", label: "Rider Photo" },
  { key: "created_at", label: "Registered (IST)" }
];

function getExportFieldChoices() {
  const seen = new Set(EXPORT_FIELD_CATALOG.map((f) => f.key));
  const list = [...EXPORT_FIELD_CATALOG];
  const labelMap = getDynamicFieldLabelMap();
  for (const [k, lbl] of Object.entries(labelMap)) {
    if (!seen.has(k) && !["full_name", "mobile", "vehicle_no", "vehicle_type", "designation", "department", "firm_id", "password", "approver_id"].includes(k)) {
      seen.add(k);
      list.push({ key: k, label: lbl });
    }
  }
  return list;
}

function renderExportFieldsSelector(selectedArr = []) {
  const grid = $("cp-exp-fields-grid");
  if (!grid) return;
  const choices = getExportFieldChoices();
  const useAll = !Array.isArray(selectedArr) || !selectedArr.length;
  const selectedSet = new Set(selectedArr || []);
  grid.innerHTML = choices.map((c) => `
    <label class="exp-field-chk">
      <input type="checkbox" class="cp-exp-field-cb" value="${esc(c.key)}" ${useAll || selectedSet.has(c.key) ? "checked" : ""} />
      <span>${esc(c.label)}</span>
    </label>
  `).join("");
}

function toggleAllExportFields(checked) {
  document.querySelectorAll(".cp-exp-field-cb").forEach((cb) => { cb.checked = checked; });
}

function formatAadhaarForExport(rawVal) {
  const digits = String(rawVal || "").replace(/\D/g, "");
  if (!digits) return "";
  if (reportExportSettings.export_aadhaar_format === "full") return digits;
  if (digits.length >= 4) return `XXXX-XXXX-${digits.slice(-4)}`;
  return "XXXX-XXXX";
}

async function loadReportExportSettings() {
  try {
    const res = await apiFetch("/api/reports/export-settings");
    if (res.settings) reportExportSettings = { ...reportExportSettings, ...res.settings };
  } catch {}
}

async function loadExportAdminSettings() {
  try {
    const res = await apiFetch("/api/admin/settings");
    const s = res.settings || {};
    if ($("cp-exp-user")) $("cp-exp-user").checked = s.export_include_user !== "0";
    if ($("cp-exp-dt")) $("cp-exp-dt").checked = s.export_include_datetime !== "0";
    if ($("cp-exp-tpl")) $("cp-exp-tpl").value = s.export_filename_template || "NCRVS_{report}_{date}_{time}";
    if ($("cp-exp-aadhaar")) {
      $("cp-exp-aadhaar").value = s.export_aadhaar_format || "masked";
      syncCustomSelect($("cp-exp-aadhaar"));
    }
    let sel = [];
    try { sel = JSON.parse(s.export_selected_fields || "[]"); } catch { sel = []; }
    renderExportFieldsSelector(sel);
    updateExportPreview();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function buildExportFilename(reportSlug) {
  const parts = getISTParts(new Date());
  const dateStr = parts.date;
  const timeStr = parts.timeFile;
  const userStr = (state.user?.username || "admin").replace(/[^a-zA-Z0-9_-]/g, "");
  const tpl = ($("cp-exp-tpl")?.value || reportExportSettings.export_filename_template || "NCRVS_{report}_{date}_{time}").trim();
  const clean = tpl
    .replace(/\{report\}/gi, reportSlug)
    .replace(/\{date\}/gi, dateStr)
    .replace(/\{time\}/gi, timeStr)
    .replace(/\{user\}/gi, userStr)
    .replace(/[\\/:*?"<>|]/g, "_");
  return `${clean}.xlsx`;
}

function updateExportPreview() {
  if ($("cp-exp-preview")) {
    $("cp-exp-preview").textContent = buildExportFilename("GateLogs");
  }
}

async function handleSaveExportSettings(e) {
  e.preventDefault();
  const checkedFields = Array.from(document.querySelectorAll(".cp-exp-field-cb:checked")).map((cb) => cb.value);
  const aadhaarFmt = $("cp-exp-aadhaar")?.value || "masked";
  const payload = {
    export_include_user: $("cp-exp-user")?.checked ? "1" : "0",
    export_include_datetime: $("cp-exp-dt")?.checked ? "1" : "0",
    export_filename_template: $("cp-exp-tpl")?.value.trim() || "NCRVS_{report}_{date}_{time}",
    export_aadhaar_format: aadhaarFmt,
    export_selected_fields: JSON.stringify(checkedFields)
  };
  try {
    await apiFetch("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    reportExportSettings = {
      export_include_user: payload.export_include_user === "1",
      export_include_datetime: payload.export_include_datetime === "1",
      export_filename_template: payload.export_filename_template,
      export_aadhaar_format: aadhaarFmt,
      export_selected_fields: checkedFields
    };
    showToast("Export settings saved!", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

function switchReportTab(repTab) {
  activeReportTab = repTab;
  localStorage.setItem("ncrvs_active_rep_tab", repTab);
  document.querySelectorAll('.cp-tab[data-rep]').forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rep === repTab);
  });
  $("rep-individual-wrap")?.classList.toggle("hidden", repTab !== "individual");
  renderCurrentReport();
}

function openIndividualDossier(value) {
  activeReportTab = "individual";
  document.querySelectorAll('.cp-tab[data-rep]').forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rep === "individual");
  });
  $("rep-individual-wrap")?.classList.remove("hidden");
  const sel = $("rep-individual-select");
  if (sel && value) {
    sel.value = value;
    syncCustomSelect(sel);
  }
  renderCurrentReport();
}

function populateIndividualReportSelect() {
  const sel = $("rep-individual-select");
  if (!sel) return;
  const prev = sel.value;
  const userOpts = directoryReportCache.map((u) => {
    const vehSummary = (u.vehicles || []).map((v) => v.vehicle_no).join(", ");
    return `<option value="user:${u.id}">${esc(u.full_name)} (@${esc(u.username)})${vehSummary ? ` — ${esc(vehSummary)}` : ""}</option>`;
  });
  const vehOpts = [];
  for (const u of directoryReportCache) {
    for (const v of u.vehicles || []) {
      vehOpts.push(`<option value="veh:${esc(v.vehicle_no)}">${esc(v.vehicle_no)} (${esc(v.vehicle_type || "2W")}) — ${esc(u.full_name)}</option>`);
    }
  }
  sel.innerHTML = `<option value="">Select Rider or Vehicle...</option>
    ${userOpts.length ? `<optgroup label="Riders / Staff">${userOpts.join("")}</optgroup>` : ""}
    ${vehOpts.length ? `<optgroup label="Vehicles">${vehOpts.join("")}</optgroup>` : ""}`;
  if (prev) sel.value = prev;
  enhanceAllSelects($("rep-individual-wrap") || document);
}

function clearReportFilters() {
  if ($("rep-from")) $("rep-from").value = "";
  if ($("rep-to")) $("rep-to").value = "";
  if ($("rep-search")) $("rep-search").value = "";
  loadCurrentReport();
}

async function loadCurrentReport() {
  const from = $("rep-from")?.value || "";
  const to = $("rep-to")?.value || "";
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);

  try {
    const perms = state.user?.permissions || {};
    const isSuper = state.user?.role === "SUPER_ADMIN" || !!perms.all;
    const canGate = isSuper || !!perms.view_gate_logs || !!perms.view_logs_reports || state.user?.role === "SUPERVISOR" || state.user?.role === "GUARD";
    const canAudit = isSuper || !!perms.view_audit_logs;
    const canApprovals = isSuper || !!perms.approve_requests || state.user?.role === "SUPERVISOR";

    document.querySelector('.cp-tab[data-rep="audit"]')?.classList.toggle("hidden", !canAudit);
    document.querySelector('.cp-tab[data-rep="approvals"]')?.classList.toggle("hidden", !canApprovals);

    const jobs = [];
    if (canGate) {
      jobs.push(apiFetch(`/api/reports/gate-logs?${qs}`).then((r) => { gateLogsCache = r.logs || []; }));
      jobs.push(apiFetch("/api/reports/directory").then((r) => { directoryReportCache = r.users || []; }));
    }
    if (canApprovals) {
      jobs.push(apiFetch("/api/approvals?status=ALL").then((r) => { approvalsReportCache = r.requests || []; }));
    }
    if (canAudit) {
      jobs.push(apiFetch(`/api/reports/audit-logs?${qs}`).then((r) => { auditLogsCache = r.logs || []; }));
    }
    await Promise.all(jobs);

    populateIndividualReportSelect();
    $("rep-individual-wrap")?.classList.toggle("hidden", activeReportTab !== "individual");

    if ($("rep-kpi-gate-total")) $("rep-kpi-gate-total").textContent = gateLogsCache.length;
    if ($("rep-kpi-inside")) $("rep-kpi-inside").textContent = gateLogsCache.filter((l) => l.movement_type === "ENTRY" && !l.exit_time).length;
    if ($("rep-kpi-flags")) $("rep-kpi-flags").textContent = gateLogsCache.filter((l) => l.safety_status === "FLAGGED" || Number(l.is_overstay) === 1).length;
    if ($("rep-kpi-audit")) $("rep-kpi-audit").textContent = auditLogsCache.length;

    renderCurrentReport();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function getFlattenedDirectoryRows() {
  const flat = [];
  for (const u of directoryReportCache) {
    let extra = {};
    try { extra = JSON.parse(u.extra_data_json || "{}"); } catch { extra = {}; }
    const vehs = u.vehicles && u.vehicles.length ? u.vehicles : [null];
    for (const v of vehs) {
      flat.push({
        user_id: u.id,
        full_name: u.full_name || "",
        username: u.username || "",
        role: u.role || "",
        mobile: u.mobile || "",
        designation: u.designation || "",
        firm_or_dept: u.firm_name || u.department || "",
        is_active: Number(u.is_active) === 1 ? "ACTIVE" : "DISABLED",
        extra,
        rider_photo: extra.rider_photo || "",
        created_at: u.created_at || "",
        vehicle_no: v ? v.vehicle_no : "—",
        vehicle_type: v ? (v.vehicle_type || "2W") : "—",
        vehicle_model: v ? (v.vehicle_model || "") : "",
        category: v ? (v.category || extra.category || "") : (extra.category || ""),
        dl_no: v ? (v.dl_no || extra.dl_no || "") : (extra.dl_no || ""),
        pass_status: v ? (v.pass_status || "ACTIVE") : "NO VEHICLE",
        has_vehicle_photo: v ? (Number(v.has_vehicle_photo) === 1 || !!v.vehicle_photo || !!extra.vehicle_photo) : !!extra.vehicle_photo,
        is_primary: v ? (Number(v.is_primary) === 1 ? "Primary" : "Extra") : "—"
      });
    }
  }
  return flat;
}

function getDynamicFieldLabelMap() {
  const map = {
    aadhaar_no: "Aadhaar Number",
    dl_no: "DL No",
    rider_photo: "Rider Photo",
    vehicle_photo: "Vehicle Photo",
    vehicle_model: "Vehicle Model",
    category: "Category",
    firm_id: "Contractor Firm"
  };
  for (const list of Object.values(state.fieldsByRole || {})) {
    for (const f of list || []) {
      if (f.field_key && f.label) map[f.field_key] = f.label;
    }
  }
  for (const f of selfRegFieldsCache || []) {
    if (f.field_key && f.label) map[f.field_key] = f.label;
  }
  return map;
}

function formatFieldKeyLabel(key, labelMap) {
  if (labelMap[key]) return labelMap[key];
  return String(key || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function collectExtraKeys(extraObjects, skipKeys = new Set()) {
  const keys = new Set();
  for (const ex of extraObjects) {
    if (!ex || typeof ex !== "object") continue;
    for (const k of Object.keys(ex)) {
      if (!skipKeys.has(k)) keys.add(k);
    }
  }
  return Array.from(keys);
}

function formatExtraValueForExcel(val, key = "") {
  if (key === "aadhaar_no") return formatAadhaarForExport(val);
  const s = String(val ?? "").trim();
  if (!s) return "";
  if (s.startsWith("data:image/") || /photo/i.test(key)) {
    return "Attached";
  }
  return s;
}

function getIndividualDossierData() {
  const selVal = $("rep-individual-select")?.value || "";
  let user = null;
  let targetVeh = "";
  if (selVal.startsWith("user:")) {
    const uid = Number(selVal.slice(5));
    user = directoryReportCache.find((u) => Number(u.id) === uid) || null;
  } else if (selVal.startsWith("veh:")) {
    targetVeh = selVal.slice(4).toUpperCase();
    user = directoryReportCache.find((u) => (u.vehicles || []).some((v) => (v.vehicle_no || "").toUpperCase() === targetVeh)) || null;
  }

  const vehSet = new Set();
  if (targetVeh) vehSet.add(targetVeh);
  if (user) {
    for (const v of user.vehicles || []) {
      if (v.vehicle_no) vehSet.add(v.vehicle_no.toUpperCase());
    }
  }

  const gateLogs = gateLogsCache.filter((l) => {
    if (targetVeh) return (l.vehicle_no || "").toUpperCase() === targetVeh;
    if (user) {
      return Number(l.user_id) === Number(user.id) || vehSet.has((l.vehicle_no || "").toUpperCase());
    }
    return false;
  });

  const approvals = approvalsReportCache.filter((a) => {
    if (targetVeh) return (a.vehicle_no || "").toUpperCase() === targetVeh;
    if (user) {
      return (user.mobile && a.mobile === user.mobile) || vehSet.has((a.vehicle_no || "").toUpperCase());
    }
    return false;
  });

  return { selVal, user, targetVeh, vehicles: user?.vehicles || [], gateLogs, approvals };
}

function getFilteredReportRows(tabOverride = activeReportTab) {
  const q = ($("rep-search")?.value || "").trim().toLowerCase();
  if (tabOverride === "gate") {
    return gateLogsCache.filter((l) => !q ||
      (l.vehicle_no || "").toLowerCase().includes(q) ||
      (l.owner_name || "").toLowerCase().includes(q) ||
      (l.guard_name || "").toLowerCase().includes(q) ||
      (l.firm_name || "").toLowerCase().includes(q) ||
      (l.department || "").toLowerCase().includes(q)
    );
  }
  if (tabOverride === "directory") {
    return getFlattenedDirectoryRows().filter((r) => !q ||
      r.full_name.toLowerCase().includes(q) ||
      r.username.toLowerCase().includes(q) ||
      r.mobile.toLowerCase().includes(q) ||
      r.vehicle_no.toLowerCase().includes(q) ||
      r.firm_or_dept.toLowerCase().includes(q) ||
      r.designation.toLowerCase().includes(q) ||
      r.role.toLowerCase().includes(q)
    );
  }
  if (tabOverride === "approvals") {
    return approvalsReportCache.filter((a) => !q ||
      (a.request_code || "").toLowerCase().includes(q) ||
      (a.full_name || "").toLowerCase().includes(q) ||
      (a.vehicle_no || "").toLowerCase().includes(q) ||
      (a.mobile || "").toLowerCase().includes(q) ||
      (a.linked_firm_name || a.department || "").toLowerCase().includes(q) ||
      (a.status || "").toLowerCase().includes(q)
    );
  }
  if (tabOverride === "audit") {
    return auditLogsCache.filter((a) => !q ||
      (a.actor_username || "").toLowerCase().includes(q) ||
      (a.action || "").toLowerCase().includes(q) ||
      (a.target || "").toLowerCase().includes(q) ||
      (a.details_json || "").toLowerCase().includes(q)
    );
  }
  return [];
}

function renderCurrentReport() {
  const host = $("rep-table-host");
  if (!host) return;

  if (activeReportTab === "individual") {
    const dossier = getIndividualDossierData();
    if (!dossier.selVal || (!dossier.user && !dossier.targetVeh)) {
      host.innerHTML = `<div class="glass-panel muted-sm" style="padding:1.4rem;">
        Select any <strong>Rider / Staff</strong> or <strong>Vehicle Number</strong> from the dropdown above (or click <em>Dossier</em> in the Riders &amp; Vehicles tab) to view their complete profile, attached vehicles, and full Entry/Exit log history.
      </div>`;
      return;
    }

    const u = dossier.user;
    let extra = {};
    try { extra = JSON.parse(u?.extra_data_json || "{}"); } catch { extra = {}; }
    const avatarHtml = extra.rider_photo
      ? `<img src="${esc(extra.rider_photo)}" alt="${esc(u?.full_name || "")}" class="u-avatar-img" onclick="openPhotoLightbox('${esc(extra.rider_photo)}', '${esc(u?.full_name || "Rider")} - Photo')" />`
      : esc((u?.full_name || dossier.targetVeh || "R").charAt(0).toUpperCase());

    const vehBadges = (dossier.vehicles || []).map((v) => `
      <span class="pass-pill">
        <strong class="mono">${esc(v.vehicle_no)}</strong> (${esc(v.vehicle_type || "2W")})${v.vehicle_model ? ` • ${esc(v.vehicle_model)}` : ""}${v.dl_no ? ` • DL: ${esc(v.dl_no)}` : ""} &bull; ${esc(v.pass_status || "ACTIVE")}
      </span>
    `).join("") || `<span class="muted-sm">No registered vehicles</span>`;

    const labelMap = getDynamicFieldLabelMap();
    const skipDossier = new Set(["full_name", "mobile", "vehicle_no", "vehicle_type", "designation", "department", "password", "approver_id", "rider_photo", "vehicle_photo"]);
    const extraChips = Object.entries(extra)
      .filter(([k, v]) => !skipDossier.has(k) && v !== undefined && v !== null && String(v).trim() !== "" && !String(v).startsWith("data:image/"))
      .map(([k, v]) => `<span class="pass-pill">${esc(formatFieldKeyLabel(k, labelMap))}: <strong>${esc(String(v))}</strong></span>`)
      .join("");

    const gateTrs = dossier.gateLogs.map((l) => `<tr>
      <td class="mono">#${l.id}</td>
      <td class="mono" style="font-weight:700;">${esc(l.vehicle_no)}</td>
      <td><span class="u-role-tag ${l.movement_type === "ENTRY" ? "rider" : "admin"}">${esc(l.movement_type)}</span></td>
      <td>${esc(l.gate_name || "Main Gate")}<span class="tbl-sub-txt">${esc(l.guard_name || "—")}</span></td>
      <td><span class="u-role-tag ${l.safety_status === "PASS" ? "rider" : "admin"}">${esc(l.safety_status || "PASS")}</span></td>
      <td class="mono" style="font-size:0.72rem;">In: ${esc(formatIST(l.entry_time))}<span class="tbl-sub-txt">Out: ${l.exit_time ? esc(formatIST(l.exit_time)) : "Inside"}</span></td>
    </tr>`).join("");

    host.innerHTML = `
      <div class="glass-panel dossier-summary-card" style="margin-bottom:1rem;padding:1.15rem 1.25rem;">
        <div class="dossier-head">
          <div class="u-card-identity">
            <div class="u-card-avatar">${avatarHtml}</div>
            <div>
              <h3 style="margin:0;font-size:1.08rem;">${esc(u?.full_name || dossier.targetVeh)}</h3>
              <div class="muted-sm mono">@${esc(u?.username || "—")} &bull; ${esc(u?.role || "RIDER")} &bull; ${esc(u?.mobile || "No Mobile")}</div>
              <div class="muted-sm">${esc(u?.firm_name || u?.department || "No Dept/Firm")}${u?.designation ? ` &bull; ${esc(u.designation)}` : ""}</div>
            </div>
          </div>
          <div class="dossier-stats">
            <span class="u-role-tag ${Number(u?.is_active) === 1 ? "rider" : "admin"}">${Number(u?.is_active) === 1 ? "ACTIVE" : "DISABLED"}</span>
            <span class="pass-pill">Gate Logs: <strong>${dossier.gateLogs.length}</strong></span>
          </div>
        </div>
        <div class="dossier-vehs">${vehBadges}${extraChips}</div>
      </div>
      ${dossier.gateLogs.length
        ? `<div class="dir-table-wrap"><table class="dir-table">
            <thead><tr><th>Log</th><th>Vehicle</th><th>Movement</th><th>Gate &amp; Guard</th><th>Safety</th><th>Timing (IST)</th></tr></thead>
            <tbody>${gateTrs}</tbody>
          </table></div>`
        : `<div class="glass-panel muted-sm">No Gate Entry/Exit logs recorded yet for this Rider / Vehicle.</div>`}
    `;
    return;
  }

  const rows = getFilteredReportRows(activeReportTab);
  if (!rows.length) {
    host.innerHTML = `<div class="glass-panel muted-sm">No records found for the selected filter.</div>`;
    return;
  }

  if (activeReportTab === "gate") {
    const trs = rows.map((l) => `<tr>
      <td class="mono" style="font-weight:700;color:#fff;">${esc(l.vehicle_no)}<span class="tbl-sub-txt">${esc(l.vehicle_type || "2W")}</span></td>
      <td><strong>${esc(l.owner_name || "—")}</strong><span class="tbl-sub-txt">${esc(l.firm_name || l.department || l.category || "—")}</span></td>
      <td><span class="u-role-tag ${l.movement_type === "ENTRY" ? "rider" : "admin"}">${esc(l.movement_type)}</span></td>
      <td>${esc(l.gate_name || "Main Gate")}<span class="tbl-sub-txt">${esc(l.guard_name || "—")}</span></td>
      <td><span class="u-role-tag ${l.safety_status === "PASS" ? "rider" : "admin"}">${esc(l.safety_status || "PASS")}</span></td>
      <td class="mono" style="font-size:0.72rem;">In: ${esc(formatIST(l.entry_time))}<span class="tbl-sub-txt">Out: ${l.exit_time ? esc(formatIST(l.exit_time)) : "Inside"}</span></td>
    </tr>`).join("");

    host.innerHTML = `<div class="dir-table-wrap"><table class="dir-table">
      <thead><tr><th>Vehicle</th><th>Owner / Dept / Firm</th><th>Movement</th><th>Gate &amp; Guard</th><th>Safety</th><th>Timing</th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>`;
  } else if (activeReportTab === "directory") {
    const trs = rows.map((r) => `<tr>
      <td><strong>${esc(r.full_name)}</strong><span class="tbl-sub-txt mono">@${esc(r.username)} &bull; ${esc(r.role)}</span></td>
      <td class="mono">${esc(r.mobile || "—")}<span class="tbl-sub-txt">${esc(r.firm_or_dept || "—")}</span></td>
      <td class="mono" style="font-weight:700;">${esc(r.vehicle_no)}<span class="tbl-sub-txt">${esc(r.vehicle_type)} ${r.vehicle_model ? `• ${esc(r.vehicle_model)}` : ""}</span></td>
      <td>${esc(r.category || r.designation || "—")}<span class="tbl-sub-txt">${esc(r.dl_no ? `DL: ${r.dl_no}` : r.is_primary)}</span></td>
      <td><span class="u-role-tag ${r.pass_status === "ACTIVE" ? "rider" : "admin"}">${esc(r.pass_status)}</span></td>
      <td><button type="button" class="btn-ghost-sm" onclick="openIndividualDossier('user:${r.user_id}')">View Dossier</button></td>
    </tr>`).join("");

    host.innerHTML = `<div class="dir-table-wrap"><table class="dir-table">
      <thead><tr><th>Rider / Staff</th><th>Mobile &amp; Firm</th><th>Vehicle</th><th>Category / DL</th><th>Pass Status</th><th>History</th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>`;
  } else if (activeReportTab === "approvals") {
    const trs = rows.map((a) => {
      const cls = a.status === "APPROVED" ? "rider" : a.status === "REJECTED" ? "admin" : "";
      return `<tr>
        <td class="mono" style="font-weight:700;">${esc(a.request_code)}<span class="tbl-sub-txt">${esc(formatIST(a.created_at))}</span></td>
        <td><strong>${esc(a.full_name)}</strong><span class="tbl-sub-txt mono">${esc(a.mobile || "—")}</span></td>
        <td class="mono">${esc(a.vehicle_no)}<span class="tbl-sub-txt">${esc(a.vehicle_type || "2W")}</span></td>
        <td>${esc(a.linked_firm_name || a.department || "—")}<span class="tbl-sub-txt">${esc(a.approver_name || "Depot Command")}</span></td>
        <td><span class="u-role-tag ${cls}">${esc(a.status)}</span></td>
        <td style="font-size:0.74rem;">${esc(a.remarks || "—")}<span class="tbl-sub-txt">${a.reviewed_at ? esc(formatIST(a.reviewed_at)) : ""}</span></td>
      </tr>`;
    }).join("");

    host.innerHTML = `<div class="dir-table-wrap"><table class="dir-table">
      <thead><tr><th>Request</th><th>Applicant</th><th>Vehicle</th><th>Firm &amp; Approver</th><th>Status</th><th>Review</th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>`;
  } else {
    const trs = rows.map((a) => {
      const isAlert = /FAIL|DELETE|REJECT/.test(a.action);
      const isGood = /APPROVE|CREATE|LOGIN$/.test(a.action);
      return `<tr>
        <td class="mono" style="font-size:0.72rem;">#${a.id}<span class="tbl-sub-txt">${esc(formatIST(a.created_at))}</span></td>
        <td><strong class="mono">@${esc(a.actor_username || "system")}</strong></td>
        <td><span class="u-role-tag ${isAlert ? "admin" : isGood ? "rider" : ""}">${esc(a.action)}</span></td>
        <td class="mono">${esc(a.target || "—")}</td>
        <td style="max-width:300px;word-break:break-word;font-size:0.73rem;">${esc(a.details_json || "{}")}</td>
      </tr>`;
    }).join("");

    host.innerHTML = `<div class="dir-table-wrap"><table class="dir-table">
      <thead><tr><th>ID &amp; Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>`;
  }
}

function appendStyledExcelSheet(wb, { sheetName, title, headers, rows }) {
  const safeSheet = String(sheetName || "Report").replace(/[\\/*?:[\]]/g, "_").slice(0, 31);
  const ws = wb.addWorksheet(safeSheet, { views: [{ state: "frozen", ySplit: 5 }] });
  const colCount = headers.length;

  ws.mergeCells(1, 1, 1, colCount);
  const r1 = ws.getCell(1, 1);
  r1.value = title;
  r1.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
  r1.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
  r1.alignment = { vertical: "middle", horizontal: "center" };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, colCount);
  const r2 = ws.getCell(2, 1);
  r2.value = `North Central Railway • Coaching Depot Kanpur | Total Records: ${rows.length}`;
  r2.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFF59E0B" } };
  r2.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
  r2.alignment = { vertical: "middle", horizontal: "center" };
  ws.getRow(2).height = 22;

  ws.mergeCells(3, 1, 3, colCount);
  const metaParts = [];
  if (reportExportSettings.export_include_user) {
    metaParts.push(`Exported By: ${state.user?.full_name || "Admin"} (@${state.user?.username || "admin"} • ${state.user?.role || ""})`);
  }
  if (reportExportSettings.export_include_datetime) {
    metaParts.push(`Exported On: ${formatIST(new Date())} IST`);
  }
  const r3 = ws.getCell(3, 1);
  r3.value = metaParts.length ? metaParts.join("   |   ") : "Official NCRVS Depot Report";
  r3.font = { name: "Calibri", size: 9.5, italic: true, color: { argb: "FF334155" } };
  r3.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  r3.alignment = { vertical: "middle", horizontal: "center" };
  ws.getRow(3).height = 20;

  ws.getRow(4).height = 8;

  const headerRow = ws.getRow(5);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = {
      top: { style: "thin", color: { argb: "FF334155" } },
      bottom: { style: "medium", color: { argb: "FFF59E0B" } },
      left: { style: "thin", color: { argb: "FF334155" } },
      right: { style: "thin", color: { argb: "FF334155" } }
    };
  });

  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: colCount } };

  rows.forEach((vals, idx) => {
    const row = ws.addRow(vals);
    row.height = 20;
    const zebraBg = idx % 2 === 0 ? "FFFFFFFF" : "FFF8FAFC";

    row.eachCell((cell, colNum) => {
      cell.font = { name: "Calibri", size: 10, color: { argb: "FF0F172A" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: zebraBg } };
      cell.alignment = { vertical: "middle", horizontal: colNum === 1 ? "center" : "left", wrapText: true };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } }
      };

      const vStr = String(cell.value || "");
      if (/^(PASS|ENTRY|APPROVED|ACTIVE|LOGIN|APPROVE_REQUEST)$/.test(vStr)) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCFCE7" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF166534" } };
      } else if (/FLAGGED|FAIL|DELETE|REJECT|DISABLED|SUSPENDED/.test(vStr)) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE4E6" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF9F1239" } };
      } else if (/EXIT|PROMOTE|PENDING/.test(vStr)) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF92400E" } };
      }
    });
  });

  ws.columns.forEach((col, i) => {
    let maxLen = headers[i].length + 4;
    col.eachCell({ includeEmpty: true }, (cell, rowNum) => {
      if (rowNum >= 5 && cell.value != null) {
        maxLen = Math.max(maxLen, Math.min(48, String(cell.value).length + 3));
      }
    });
    col.width = maxLen;
  });
}

function mapGateRowsForExcel(rows) {
  return rows.map((item) => [
    item.id,
    item.vehicle_no,
    item.vehicle_type || "2W",
    item.owner_name || "",
    item.category || "",
    item.firm_name || item.department || "",
    item.movement_type || "",
    item.gate_name || "Main Gate",
    item.guard_name || "",
    item.safety_status || "PASS",
    formatIST(item.entry_time),
    item.exit_time ? formatIST(item.exit_time) : "Inside",
    item.safety_notes || ""
  ]);
}

function buildDirectoryExcelPayload(rows) {
  const labelMap = getDynamicFieldLabelMap();
  const skip = new Set(["full_name", "mobile", "vehicle_no", "vehicle_type", "designation", "department", "firm_id", "password", "approver_id", "category", "dl_no", "vehicle_model", "vehicle_photo"]);
  const extraKeys = collectExtraKeys(rows.map((r) => r.extra), skip);
  if (!extraKeys.includes("aadhaar_no")) extraKeys.unshift("aadhaar_no");

  const allCols = [
    { key: "user_id", header: "User ID", get: (r) => r.user_id },
    { key: "full_name", header: "Full Name", get: (r) => r.full_name },
    { key: "username", header: "Username", get: (r) => `@${r.username}` },
    { key: "role", header: "Role", get: (r) => r.role },
    { key: "mobile", header: "Mobile", get: (r) => r.mobile },
    { key: "designation", header: "Designation", get: (r) => r.designation },
    { key: "firm_or_dept", header: "Dept / Firm", get: (r) => r.firm_or_dept },
    { key: "is_active", header: "User Status", get: (r) => r.is_active },
    { key: "vehicle_no", header: "Vehicle No", get: (r) => r.vehicle_no },
    { key: "vehicle_type", header: "Type", get: (r) => r.vehicle_type },
    { key: "vehicle_model", header: "Model", get: (r) => r.vehicle_model },
    { key: "category", header: "Category", get: (r) => r.category },
    { key: "dl_no", header: "DL No", get: (r) => r.dl_no },
    { key: "pass_status", header: "Pass Status", get: (r) => r.pass_status },
    { key: "is_primary", header: "Primary/Extra", get: (r) => r.is_primary },
    { key: "has_vehicle_photo", header: "Vehicle Photo", get: (r) => (r.has_vehicle_photo ? "Attached" : "—") },
    ...extraKeys.map((k) => ({ key: k, header: formatFieldKeyLabel(k, labelMap), get: (r) => formatExtraValueForExcel(r.extra?.[k], k) })),
    { key: "created_at", header: "Registered (IST)", get: (r) => formatIST(r.created_at) }
  ];

  const sel = reportExportSettings.export_selected_fields;
  const activeCols = (Array.isArray(sel) && sel.length)
    ? allCols.filter((c) => sel.includes(c.key))
    : allCols;
  const finalCols = activeCols.length ? activeCols : allCols;

  return {
    headers: finalCols.map((c) => c.header),
    rows: rows.map((r) => finalCols.map((c) => c.get(r)))
  };
}

function buildApprovalsExcelPayload(rows) {
  const labelMap = getDynamicFieldLabelMap();
  const parsedExtras = rows.map((a) => {
    try { return JSON.parse(a.extra_data_json || "{}"); } catch { return {}; }
  });
  const skip = new Set(["full_name", "mobile", "vehicle_no", "vehicle_type", "designation", "department", "firm_id", "password", "approver_id"]);
  const extraKeys = collectExtraKeys(parsedExtras, skip);
  if (!extraKeys.includes("aadhaar_no")) extraKeys.unshift("aadhaar_no");

  const headers = [
    "Request Code", "Applicant Name", "Mobile", "Designation", "Vehicle No", "Type", "Dept / Firm", "Approver",
    ...extraKeys.map((k) => formatFieldKeyLabel(k, labelMap)),
    "Status", "Remarks", "Submitted (IST)", "Reviewed (IST)"
  ];

  const excelRows = rows.map((a, idx) => {
    const ex = parsedExtras[idx] || {};
    return [
      a.request_code,
      a.full_name,
      a.mobile || "",
      a.designation || "",
      a.vehicle_no,
      a.vehicle_type || "2W",
      a.linked_firm_name || a.department || "",
      a.approver_name || "Depot Command",
      ...extraKeys.map((k) => formatExtraValueForExcel(ex[k], k)),
      a.status,
      a.remarks || "",
      formatIST(a.created_at),
      a.reviewed_at ? formatIST(a.reviewed_at) : ""
    ];
  });

  return { headers, rows: excelRows };
}

function mapAuditRowsForExcel(rows) {
  return rows.map((a) => [
    a.id,
    formatIST(a.created_at),
    a.actor_username || "system",
    a.action,
    a.target || "",
    a.details_json || "{}"
  ]);
}

async function downloadExcelWorkbook(wb, reportSlug) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = buildExportFilename(reportSlug);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("Styled Excel report downloaded!", "success");
}

async function exportStyledExcel() {
  if (!window.ExcelJS) {
    showToast("Excel library still loading, please retry in a moment.", "error");
    return;
  }

  const wb = new window.ExcelJS.Workbook();

  if (activeReportTab === "individual") {
    const dossier = getIndividualDossierData();
    if (!dossier.selVal || (!dossier.user && !dossier.targetVeh)) {
      showToast("Please select a Rider or Vehicle first.", "error");
      return;
    }
    const u = dossier.user;
    const label = u ? `${u.full_name} (${dossier.targetVeh || u.username})` : dossier.targetVeh;
    let uExtra = {};
    try { uExtra = JSON.parse(u?.extra_data_json || "{}"); } catch { uExtra = {}; }
    const dossierRows = (dossier.vehicles.length ? dossier.vehicles : [null]).map((v) => ({
      user_id: u?.id || "",
      full_name: u?.full_name || "",
      username: u?.username || "",
      role: u?.role || "",
      mobile: u?.mobile || "",
      designation: u?.designation || "",
      firm_or_dept: u?.firm_name || u?.department || "",
      is_active: Number(u?.is_active) === 1 ? "ACTIVE" : "DISABLED",
      extra: uExtra,
      created_at: u?.created_at || "",
      vehicle_no: v ? v.vehicle_no : "—",
      vehicle_type: v ? (v.vehicle_type || "2W") : "—",
      vehicle_model: v ? (v.vehicle_model || "") : "",
      category: v ? (v.category || uExtra.category || "") : (uExtra.category || ""),
      dl_no: v ? (v.dl_no || uExtra.dl_no || "") : (uExtra.dl_no || ""),
      pass_status: v ? (v.pass_status || "ACTIVE") : "NO VEHICLE",
      is_primary: v ? (Number(v.is_primary) === 1 ? "Primary" : "Extra") : "—",
      has_vehicle_photo: v ? (Number(v.has_vehicle_photo) === 1 || !!v.vehicle_photo || !!uExtra.vehicle_photo) : !!uExtra.vehicle_photo
    }));
    const dirPayload = buildDirectoryExcelPayload(dossierRows);

    appendStyledExcelSheet(wb, {
      sheetName: "Rider & Vehicles",
      title: `NCRVS — INDIVIDUAL DOSSIER: ${label}`,
      headers: dirPayload.headers,
      rows: dirPayload.rows
    });

    appendStyledExcelSheet(wb, {
      sheetName: "Entry-Exit History",
      title: `NCRVS — GATE ENTRY / EXIT HISTORY: ${label}`,
      headers: ["Log ID", "Vehicle No", "Type", "Owner Name", "Category", "Dept / Firm", "Movement", "Gate", "Guard", "Safety", "Entry Time (IST)", "Exit Time (IST)", "Remarks"],
      rows: mapGateRowsForExcel(dossier.gateLogs)
    });

    await downloadExcelWorkbook(wb, `Dossier_${(dossier.targetVeh || u?.username || "Rider").replace(/[^a-zA-Z0-9_-]/g, "")}`);
    return;
  }

  const rows = getFilteredReportRows(activeReportTab);
  if (!rows.length) {
    showToast("No records to export.", "error");
    return;
  }

  if (activeReportTab === "gate") {
    appendStyledExcelSheet(wb, {
      sheetName: "Gate & Vehicle Logs",
      title: "NCRVS — COACHING DEPOT KANPUR | VEHICLE GATE & SAFETY REPORT",
      headers: ["Log ID", "Vehicle No", "Type", "Owner Name", "Category", "Dept / Firm", "Movement", "Gate", "Guard", "Safety", "Entry Time (IST)", "Exit Time (IST)", "Remarks"],
      rows: mapGateRowsForExcel(rows)
    });
    await downloadExcelWorkbook(wb, "GateLogs");
  } else if (activeReportTab === "directory") {
    const dirPayload = buildDirectoryExcelPayload(rows);
    appendStyledExcelSheet(wb, {
      sheetName: "Riders & Vehicles",
      title: "NCRVS — COACHING DEPOT KANPUR | ALL RIDERS & VEHICLES DIRECTORY",
      headers: dirPayload.headers,
      rows: dirPayload.rows
    });
    await downloadExcelWorkbook(wb, "RidersVehicles");
  } else if (activeReportTab === "approvals") {
    const appPayload = buildApprovalsExcelPayload(rows);
    appendStyledExcelSheet(wb, {
      sheetName: "Approvals & Requests",
      title: "NCRVS — COACHING DEPOT KANPUR | SELF-REGISTRATION APPROVALS",
      headers: appPayload.headers,
      rows: appPayload.rows
    });
    await downloadExcelWorkbook(wb, "Approvals");
  } else {
    appendStyledExcelSheet(wb, {
      sheetName: "Admin Audit Logs",
      title: "NCRVS — COACHING DEPOT KANPUR | SYSTEM & ADMIN AUDIT LOGS",
      headers: ["Log ID", "Date & Time (IST)", "Actor Username", "Action", "Target", "Details"],
      rows: mapAuditRowsForExcel(rows)
    });
    await downloadExcelWorkbook(wb, "AuditLogs");
  }
}

async function exportAllReportsWorkbook() {
  if (!window.ExcelJS) {
    showToast("Excel library still loading, please retry in a moment.", "error");
    return;
  }
  const wb = new window.ExcelJS.Workbook();
  const dirRows = getFilteredReportRows("directory");
  const gateRows = getFilteredReportRows("gate");
  const appRows = getFilteredReportRows("approvals");
  const audRows = getFilteredReportRows("audit");

  if (dirRows.length) {
    const dirPayload = buildDirectoryExcelPayload(dirRows);
    appendStyledExcelSheet(wb, {
      sheetName: "Riders & Vehicles",
      title: "NCRVS — ALL RIDERS & VEHICLES DIRECTORY",
      headers: dirPayload.headers,
      rows: dirPayload.rows
    });
  }
  if (gateRows.length) {
    appendStyledExcelSheet(wb, {
      sheetName: "Gate Entry-Exit Logs",
      title: "NCRVS — VEHICLE GATE & SAFETY LOGS",
      headers: ["Log ID", "Vehicle No", "Type", "Owner Name", "Category", "Dept / Firm", "Movement", "Gate", "Guard", "Safety", "Entry Time (IST)", "Exit Time (IST)", "Remarks"],
      rows: mapGateRowsForExcel(gateRows)
    });
  }
  if (appRows.length) {
    const appPayload = buildApprovalsExcelPayload(appRows);
    appendStyledExcelSheet(wb, {
      sheetName: "Self-Reg Approvals",
      title: "NCRVS — SELF-REGISTRATION APPROVALS",
      headers: appPayload.headers,
      rows: appPayload.rows
    });
  }
  if (audRows.length) {
    appendStyledExcelSheet(wb, {
      sheetName: "Admin Audit Logs",
      title: "NCRVS — SYSTEM & ADMIN AUDIT LOGS",
      headers: ["Log ID", "Date & Time (IST)", "Actor Username", "Action", "Target", "Details"],
      rows: mapAuditRowsForExcel(audRows)
    });
  }

  if (!wb.worksheets.length) {
    showToast("No report records available to export.", "error");
    return;
  }

  await downloadExcelWorkbook(wb, "MasterReport");
}

// ==================== GRANULAR PERMISSIONS SYSTEM ====================
const PERMISSION_CATALOG = [
  { key: "view_overview", label: "View Overview", desc: "Access dashboard summary & live stats" },
  { key: "register_users", label: "Register Users & Vehicles", desc: "Create new users and attach vehicles" },
  { key: "edit_users", label: "Edit / Disable / Delete Users", desc: "Modify user details, passwords & status" },
  { key: "approve_requests", label: "Approve Self-Registrations", desc: "Review & approve pending vehicle requests" },
  { key: "manage_roles_fields", label: "Control Panel (Roles & Fields)", desc: "Create user types & customize form fields" },
  { key: "manage_permissions", label: "Assign Permissions", desc: "Promote users & grant/revoke rights" },
  { key: "gate_scan", label: "Gate Entry / Exit Scan", desc: "Scan QR passes & log vehicle movement" },
  { key: "safety_check", label: "Safety Checklist Inspection", desc: "Perform pre-entry vehicle safety checks" },
  { key: "issue_visitor_pass", label: "Issue Visitor Pass", desc: "Create 1-day temporary visitor passes" },
  { key: "force_exit", label: "Force Mark Exit", desc: "Override & close stuck inside-depot entries" },
  { key: "print_stickers", label: "Print QR Stickers & Posters", desc: "Generate & print thermal QR labels" },
  { key: "view_gate_logs", label: "View Gate & Vehicle Logs", desc: "View vehicle entry/exit & safety reports" },
  { key: "view_audit_logs", label: "View Admin & Audit Logs", desc: "View system security & admin audit trail" },
  { key: "gate_scan", label: "Gate Control & QR Scanning", desc: "Scan vehicle QR passes & record Entry / Exit" }
];

// ==================== DIGITAL QR GATE PASS & GATE CONTROL SCANNER ====================
let gateHtml5Qr = null;
let gateScannerRunning = false;
let gateTorchOn = false;
let gateLastScan = { text: "", at: 0 };
let activeGateLookup = null;

function openQrPassModal(userId, vehicleNo = "") {
  const u = (state.users || []).find((x) => Number(x.id) === Number(userId)) ||
            (directoryReportCache || []).find((x) => Number(x.id) === Number(userId));
  if (!u) {
    showToast("User record not loaded.", "error");
    return;
  }
  const vehs = u.vehicles || [];
  const veh = vehicleNo
    ? vehs.find((v) => (v.vehicle_no || "").toUpperCase() === vehicleNo.toUpperCase())
    : vehs[0];
  if (!veh) {
    showToast("No vehicle registered for this user.", "error");
    return;
  }

  let extra = {};
  try { extra = JSON.parse(u.extra_data_json || "{}"); } catch { extra = {}; }

  const qrPayload = `NCRVS:VEH:${veh.vehicle_no}:U${u.id}`;
  $("qr-pass-name").textContent = u.full_name || "Rider";
  $("qr-pass-meta").textContent = `@${u.username} • ${u.role} • ${u.mobile || "No Mobile"}`;
  $("qr-pass-veh").textContent = `${veh.vehicle_no} (${veh.vehicle_type || "2W"})`;
  $("qr-pass-dept").textContent = u.firm_name || u.department || u.designation || "Coaching Depot Kanpur";
  $("qr-code-caption").textContent = qrPayload;

  const stEl = $("qr-pass-status");
  if (stEl) {
    stEl.textContent = veh.pass_status || "ACTIVE";
    stEl.className = `u-role-tag ${veh.pass_status === "ACTIVE" ? "rider" : "admin"}`;
  }

  const av = $("qr-pass-avatar");
  if (av) {
    av.innerHTML = extra.rider_photo
      ? `<img src="${esc(extra.rider_photo)}" alt="Rider" />`
      : esc((u.full_name || "R").charAt(0).toUpperCase());
  }

  const canvasHost = $("qr-code-canvas");
  if (canvasHost) {
    canvasHost.innerHTML = "";
    if (window.QRCode) {
      new window.QRCode(canvasHost, {
        text: qrPayload,
        width: 156,
        height: 156,
        colorDark: "#0f172a",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.H
      });
    } else {
      canvasHost.textContent = qrPayload;
    }
  }
  $("qr-pass-modal")?.classList.remove("hidden");
}

function closeQrPassModal() {
  $("qr-pass-modal")?.classList.add("hidden");
}

function downloadQrPassPng() {
  const host = $("qr-code-canvas");
  const canvas = host?.querySelector("canvas");
  const img = host?.querySelector("img");
  const dataUrl = canvas ? canvas.toDataURL("image/png") : img?.src;
  if (!dataUrl) {
    showToast("QR image not ready.", "error");
    return;
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = `${($("qr-pass-veh")?.textContent || "NCRVS_QR").replace(/[^a-zA-Z0-9_-]/g, "_")}_QR.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast("QR Pass downloaded!", "success");
}

async function loadGateDashboard() {
  try {
    const res = await apiFetch("/api/gate/inside");
    const inside = res.inside || [];
    const recent = res.recent || [];
    if ($("sb-inside-pill")) $("sb-inside-pill").textContent = inside.length;
    if ($("gate-inside-badge")) $("gate-inside-badge").textContent = `Inside Depot: ${inside.length}`;

    const insideHost = $("gate-inside-host");
    if (insideHost) {
      insideHost.innerHTML = inside.length
        ? `<div class="dir-table-wrap"><table class="dir-table">
            <thead><tr><th>Vehicle</th><th>Owner</th><th>Gate &amp; In Time (IST)</th><th>Action</th></tr></thead>
            <tbody>${inside.map((r) => `<tr>
              <td class="mono" style="font-weight:700;">${esc(r.vehicle_no)}<span class="tbl-sub-txt">${esc(r.vehicle_type || "2W")}</span></td>
              <td><strong>${esc(r.owner_name || "—")}</strong><span class="tbl-sub-txt">${esc(r.firm_name || r.department || "—")}</span></td>
              <td class="mono" style="font-size:0.72rem;">${esc(r.gate_name || "Main Gate")}<span class="tbl-sub-txt">${esc(formatIST(r.entry_time))}</span></td>
              <td><button type="button" class="btn-secondary amber" onclick="quickGateExit('${esc(r.vehicle_no)}')">Mark Exit</button></td>
            </tr>`).join("")}</tbody>
          </table></div>`
        : `<div class="muted-sm" style="padding:0.75rem 0;">No vehicles currently inside Depot.</div>`;
    }

    const recentHost = $("gate-recent-host");
    if (recentHost) {
      recentHost.innerHTML = recent.length
        ? `<div class="dir-table-wrap"><table class="dir-table">
            <thead><tr><th>Vehicle</th><th>Movement</th><th>Safety</th><th>Timing (IST)</th></tr></thead>
            <tbody>${recent.map((r) => `<tr>
              <td class="mono" style="font-weight:700;">${esc(r.vehicle_no)}<span class="tbl-sub-txt">${esc(r.owner_name || "—")}</span></td>
              <td><span class="u-role-tag ${r.movement_type === "ENTRY" ? "rider" : "admin"}">${esc(r.movement_type)}</span></td>
              <td><span class="u-role-tag ${r.safety_status === "PASS" ? "rider" : "admin"}">${esc(r.safety_status || "PASS")}</span></td>
              <td class="mono" style="font-size:0.72rem;">${esc(formatIST(r.exit_time || r.entry_time))}</td>
            </tr>`).join("")}</tbody>
          </table></div>`
        : `<div class="muted-sm" style="padding:0.75rem 0;">No gate movements recorded yet.</div>`;
    }
  } catch {}
}

async function toggleGateQrScanner() {
  if (gateScannerRunning) {
    await stopGateQrScanner();
    return;
  }
  if (!window.Html5Qrcode) {
    showToast("QR Scanner library still loading.", "error");
    return;
  }
  try {
    $("gate-qr-placeholder")?.classList.add("hidden");
    gateHtml5Qr = new window.Html5Qrcode("gate-qr-reader");
    await gateHtml5Qr.start(
      { facingMode: "environment" },
      {
        fps: 10,
        qrbox: (vw, vh) => {
          const s = Math.max(140, Math.min(220, Math.floor(Math.min(vw, vh) * 0.68)));
          return { width: s, height: s };
        }
      },
      async (decodedText) => {
        const now = Date.now();
        if (decodedText === gateLastScan.text && now - gateLastScan.at < 2500) return;
        gateLastScan = { text: decodedText, at: now };
        if (navigator.vibrate) navigator.vibrate(60);
        await stopGateQrScanner();
        await lookupGateVehicle(decodedText, true);
      },
      () => {}
    );
    gateScannerRunning = true;
    gateTorchOn = false;
    if ($("gate-scan-btn-lbl")) $("gate-scan-btn-lbl").textContent = "Stop Scanner";
    $("gate-torch-btn")?.classList.remove("hidden");
  } catch (err) {
    $("gate-qr-placeholder")?.classList.remove("hidden");
    showToast("Camera error: " + (err?.message || err), "error");
  }
}

async function stopGateQrScanner() {
  if (gateHtml5Qr && gateScannerRunning) {
    try { await gateHtml5Qr.stop(); } catch {}
    try { gateHtml5Qr.clear(); } catch {}
  }
  gateHtml5Qr = null;
  gateScannerRunning = false;
  gateTorchOn = false;
  if ($("gate-scan-btn-lbl")) $("gate-scan-btn-lbl").textContent = "Start QR Scanner";
  if ($("gate-torch-btn")) {
    $("gate-torch-btn").textContent = "Flash Off";
    $("gate-torch-btn").classList.add("hidden");
  }
  $("gate-qr-placeholder")?.classList.remove("hidden");
}

async function toggleGateTorch() {
  if (!gateHtml5Qr || !gateScannerRunning) return;
  try {
    const next = !gateTorchOn;
    await gateHtml5Qr.applyVideoConstraints({ advanced: [{ torch: next }] });
    gateTorchOn = next;
    if ($("gate-torch-btn")) $("gate-torch-btn").textContent = next ? "Flash On" : "Flash Off";
  } catch {
    showToast("Flashlight not supported on this camera.", "error");
  }
}

async function scanGateQrFromFile(input) {
  const file = input.files?.[0];
  if (!file || !window.Html5Qrcode) return;
  try {
    const qr = new window.Html5Qrcode("gate-qr-reader");
    const decoded = await qr.scanFile(file, false);
    qr.clear();
    lookupGateVehicle(decoded);
  } catch {
    showToast("No valid QR code found in image.", "error");
  } finally {
    input.value = "";
  }
}

function handleManualGateLookup(e) {
  e.preventDefault();
  const q = $("gate-manual-input")?.value.trim();
  if (!q) return;
  lookupGateVehicle(q);
}

async function lookupGateVehicle(query, scrollToCard = false) {
  const host = $("gate-verify-host");
  if (!host) return;
  let cleanQuery = String(query || "").trim();
  if (/^https?:\/\//i.test(cleanQuery) && cleanQuery.includes("pass=")) {
    try {
      const u = new URL(cleanQuery);
      cleanQuery = u.searchParams.get("pass") || cleanQuery;
    } catch {}
  }
  try {
    const res = await apiFetch(`/api/gate/lookup?q=${encodeURIComponent(cleanQuery)}`);
    activeGateLookup = res;
    const v = res.vehicle;
    const o = res.owner;
    const isInside = !!res.inside;
    const nextAction = isInside ? "EXIT" : "ENTRY";
    const passActive = (v.pass_status || "ACTIVE") === "ACTIVE";

    const riderMedia = o?.rider_photo
      ? `<img src="${esc(o.rider_photo)}" alt="Rider" onclick="openPhotoLightbox('${esc(o.rider_photo)}', '${esc(o.full_name || "Rider")} - Rider Photo')" />`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;

    const vehMedia = v.vehicle_photo
      ? `<img src="${esc(v.vehicle_photo)}" alt="Vehicle" onclick="openPhotoLightbox('${esc(v.vehicle_photo)}', '${esc(v.vehicle_no)} - Vehicle Photo')" />`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M15 6h-4l-2 5H4.5"/><path d="M8 17.5h7l2.5-6.5H13l-1.5-5"/><path d="M15 6l2 2"/></svg>`;

    host.innerHTML = `
      <div class="gate-verify-card">
        <div class="flex-between" style="flex-wrap:wrap;gap:0.6rem;margin-bottom:0.9rem;">
          <div>
            <div class="gv-veh-title mono">${esc(v.vehicle_no)}</div>
            <div class="muted-sm">${esc(v.vehicle_type || "2W")}${v.vehicle_model ? ` &bull; ${esc(v.vehicle_model)}` : ""}${v.category ? ` &bull; ${esc(v.category)}` : ""}</div>
          </div>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            <span class="u-role-tag ${passActive ? "rider" : "admin"}">${esc(v.pass_status || "ACTIVE")} PASS</span>
            <span class="u-role-tag ${isInside ? "admin" : "rider"}">${isInside ? "INSIDE DEPOT" : "OUTSIDE"}</span>
          </div>
        </div>

        <div class="gv-photos-row">
          <div class="gv-photo-card ${o?.rider_photo ? "clickable" : ""}">
            <div class="gv-photo-box">${riderMedia}</div>
            <span>Rider Photo</span>
          </div>
          <div class="gv-photo-card ${v.vehicle_photo ? "clickable" : ""}">
            <div class="gv-photo-box">${vehMedia}</div>
            <span>Vehicle Photo</span>
          </div>
          <div class="gv-rider-info">
            <h4>${esc(o?.full_name || "Unknown Rider")}</h4>
            <div class="gv-info-line">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
              <span class="mono">${esc(o?.mobile || "No Mobile")}</span>
            </div>
            <div class="gv-info-line">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/></svg>
              <span>${esc(o?.firm_name || o?.department || "Kanpur Depot")}${o?.designation ? ` &bull; ${esc(o.designation)}` : ""}</span>
            </div>
            <div class="gv-info-line">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>${esc(o?.role || "RIDER")}${v.dl_no ? ` &bull; DL: ${esc(v.dl_no)}` : ""}</span>
            </div>
            ${isInside && res.open_entry?.entry_time ? `<div class="gv-info-line" style="color:var(--amber);">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              <span class="mono">In: ${esc(formatIST(res.open_entry.entry_time))} (${esc(res.open_entry.gate_name || "Main Gate")})</span>
            </div>` : ""}
          </div>
        </div>

        <div class="grid-2" style="gap:0.65rem;margin-bottom:0.8rem;">
          <div class="field" style="margin:0;">
            <label for="gate-name-sel">Gate Name</label>
            <div class="input-wrap no-icon">
              <select id="gate-name-sel">
                <option value="Main Gate">Main Gate</option>
                <option value="Yard Gate">Yard Gate</option>
                <option value="Workshop Gate">Workshop Gate</option>
              </select>
            </div>
          </div>
          <div class="field" style="margin:0;">
            <label for="gate-safety-sel">Safety Check (Helmet / DL / Pass)</label>
            <div class="input-wrap no-icon">
              <select id="gate-safety-sel">
                <option value="PASS">PASS (All Compliant)</option>
                <option value="FLAGGED">FLAGGED (No Helmet / Violation)</option>
              </select>
            </div>
          </div>
        </div>

        <div class="field" style="margin-bottom:0.9rem;">
          <label for="gate-notes-inp">Remarks (Optional)</label>
          <div class="input-wrap no-icon">
            <input id="gate-notes-inp" type="text" placeholder="e.g. Helmet worn, DL verified" />
          </div>
        </div>

        <div class="gv-actions-bar">
          <button type="button" class="gv-btn-main ${isInside ? "exit" : "entry"}" onclick="submitGateScan('${esc(v.vehicle_no)}', '${nextAction}')">
            ${isInside
              ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg><span>Mark EXIT (OUT)</span>`
              : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg><span>Allow ENTRY (IN)</span>`}
          </button>
          <button type="button" class="btn-secondary amber" onclick="toggleGateQrScanner()" title="Scan Next QR">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            <span>Scan Next</span>
          </button>
        </div>
      </div>
    `;
    enhanceAllSelects(host);
    if (scrollToCard) {
      host.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (err) {
    showToast(err.message, "error");
    host.innerHTML = `<div class="alert-error" style="margin:0;">${esc(err.message)}</div>`;
    if (scrollToCard) host.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function submitGateScan(vehicleNo, action) {
  try {
    const res = await apiFetch("/api/gate/scan", {
      method: "POST",
      body: JSON.stringify({
        vehicle_no: vehicleNo,
        action,
        gate_name: $("gate-name-sel")?.value || "Main Gate",
        safety_status: $("gate-safety-sel")?.value || "PASS",
        safety_notes: $("gate-notes-inp")?.value.trim() || ""
      })
    });
    showToast(res.message || `${action} recorded!`, "success");
    await lookupGateVehicle(vehicleNo);
    await loadGateDashboard();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function quickGateExit(vehicleNo) {
  try {
    const res = await apiFetch("/api/gate/scan", {
      method: "POST",
      body: JSON.stringify({ vehicle_no: vehicleNo, action: "EXIT", gate_name: "Main Gate", safety_status: "PASS" })
    });
    showToast(res.message || "Exit recorded!", "success");
    await loadGateDashboard();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ==================== QR STICKER CUSTOMIZER, TVS LP 46 TRIO, BIG SHEET & GATE POSTERS ====================
let stickerVehiclesCache = [];
let selectedStickerVehNos = new Set();
let activeStickerPane = "thermal";
let activeStyleTarget = "header";
let stickerCatColors = {
  "Railway Staff": { bg: "#eff6ff", ink: "#0369a1" },
  "Supervisor": { bg: "#f5f3ff", ink: "#6d28d9" },
  "Officer": { bg: "#fffbeb", ink: "#b45309" },
  "Contractor": { bg: "#ecfdf5", ink: "#047857" },
  "Vendor": { bg: "#fdf2f8", ink: "#be185d" },
  "Default": { bg: "#ffffff", ink: "#0f172a" }
};

const DEFAULT_ELEMENT_STYLES = {
  header: { font: "Arial, Helvetica, sans-serif", size_pt: 7.5, bold: true, italic: false, uppercase: true, border: true, color: "#0f172a" },
  bike_id: { font: "'Courier New', Courier, monospace", size_pt: 7, bold: true, italic: false, uppercase: true, border: false, color: "#475569" },
  vehicle_no: { font: "Arial, Helvetica, sans-serif", size_pt: 11, bold: true, italic: false, uppercase: true, border: true, color: "#0f172a" },
  rider_name: { font: "Arial, Helvetica, sans-serif", size_pt: 8.5, bold: true, italic: false, uppercase: false, border: false, color: "#1e293b" },
  details: { font: "Arial, Helvetica, sans-serif", size_pt: 7, bold: false, italic: false, uppercase: false, border: false, color: "#475569" },
  qr: { size_mm: 26, ec: "L", color: "#000000" }
};
let stickerElementStyles = JSON.parse(JSON.stringify(DEFAULT_ELEMENT_STYLES));
let stickerPolicyLoaded = false;

function switchStickerStudioMode(pane) {
  activeStickerPane = pane;
  $("layout-picker").hidden = pane === "posters";
  const rollPrint = document.querySelector('[onclick="printStickers()"]');
  if (rollPrint) rollPrint.hidden = pane !== "thermal";
  localStorage.setItem("ncrvs_active_stk_tab", pane);
  document.querySelectorAll('.cp-tab[data-stk-pane]').forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.stkPane === pane);
  });
  ["thermal", "sheet", "posters"].forEach((p) => {
    $(`stk-pane-${p}`)?.classList.toggle("hidden", p !== pane);
  });
  if (pane === "sheet" || pane === "thermal") setStickerColorMode(pane === "sheet" ? "COLOR" : "BW");
  else if (pane === "posters") renderGatePosterPreview();
  else updateStickerPreview();
}

function setStickerColorMode(mode) {
  if ($("stk-color-mode")) $("stk-color-mode").value = mode;
  $("btn-stk-mode-color")?.classList.toggle("active", mode === "COLOR");
  $("btn-stk-mode-bw")?.classList.toggle("active", mode === "BW");
  renderCategorySwatches();
  if (activeStickerPane === "sheet") renderBigSheetPreview();
  else updateStickerPreview();
}

function normalizeCatTheme(val) {
  if (!val) return { bg: "#ffffff", ink: "#0f172a" };
  if (typeof val === "string") return { bg: "#ffffff", ink: val };
  return { bg: val.bg || "#ffffff", ink: val.ink || "#0f172a" };
}

function getCategoryTheme(cat) {
  if (($("stk-color-mode")?.value || "COLOR") === "BW") {
    return { bg: "#ffffff", ink: "#0f172a" };
  }
  const key = Object.keys(stickerCatColors).find((k) => k.toLowerCase() === String(cat || "").trim().toLowerCase());
  return normalizeCatTheme(key ? stickerCatColors[key] : stickerCatColors.Default);
}

function getCategoryColor(cat) {
  return getCategoryTheme(cat).ink;
}

function parseAnyColorInput(raw) {
  const s = String(raw || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  const rgbM = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  if (rgbM) {
    const hex = [rgbM[1], rgbM[2], rgbM[3]].map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0")).join("");
    return `#${hex}`;
  }
  const cmykM = s.match(/^(?:cmyk\s*\(?\s*)?(\d{1,3}(?:\.\d+)?)\s*%?\s*,\s*(\d{1,3}(?:\.\d+)?)\s*%?\s*,\s*(\d{1,3}(?:\.\d+)?)\s*%?\s*,\s*(\d{1,3}(?:\.\d+)?)\s*%?\s*\)?$/i);
  if (cmykM) {
    const c = Math.max(0, Math.min(100, Number(cmykM[1]))) / 100;
    const m = Math.max(0, Math.min(100, Number(cmykM[2]))) / 100;
    const y = Math.max(0, Math.min(100, Number(cmykM[3]))) / 100;
    const k = Math.max(0, Math.min(100, Number(cmykM[4]))) / 100;
    const r = Math.round(255 * (1 - c) * (1 - k));
    const g = Math.round(255 * (1 - m) * (1 - k));
    const b = Math.round(255 * (1 - y) * (1 - k));
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }
  return null;
}

function hexToCmykString(hex) {
  const m = String(hex || "#000000").match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "0,0,0,100";
  const r = parseInt(m[1], 16) / 255;
  const g = parseInt(m[2], 16) / 255;
  const b = parseInt(m[3], 16) / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 0.999) return "0,0,0,100";
  const c = Math.round(((1 - r - k) / (1 - k)) * 100);
  const mg = Math.round(((1 - g - k) / (1 - k)) * 100);
  const y = Math.round(((1 - b - k) / (1 - k)) * 100);
  return `${c},${mg},${y},${Math.round(k * 100)}`;
}

function getColorLuminance(hex) {
  const m = String(hex || "#ffffff").match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 1;
  const [r, g, b] = [1, 2, 3].map((i) => {
    const v = parseInt(m[i], 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getContrastRatio(hex1, hex2) {
  const l1 = getColorLuminance(hex1);
  const l2 = getColorLuminance(hex2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function renderCategorySwatches() {
  const host = $("stk-cat-swatches");
  const editor = $("stk-cat-editor");
  const cats = new Set(Object.keys(stickerCatColors).filter((k) => k !== "Default"));
  stickerVehiclesCache.forEach((v) => { if (v.category) cats.add(v.category); });
  const list = [...cats, "Default"];
  const isBW = ($("stk-color-mode")?.value || "COLOR") === "BW";

  if (host) {
    host.innerHTML = list.map((c) => {
      const th = isBW ? { bg: "#ffffff", ink: "#0f172a" } : normalizeCatTheme(stickerCatColors[c] || stickerCatColors.Default);
      return `<span class="stk-cat-pill" style="border-color:${esc(th.ink)};"><i style="background:${esc(th.ink)};box-shadow:inset 0 0 0 2px ${esc(th.bg)};"></i>${esc(c)}</span>`;
    }).join("");
  }
  if (editor) {
    const selector = $("ink-category");
    const previous = selector.value;
    selector.replaceChildren(...list.map(name => new Option(name, name)));
    if (list.includes(previous)) selector.value = previous;
    syncCustomSelect(selector);
    editor.innerHTML = `<div class="stk-cat-editor-grid">${[selector.value].map((c) => {
      const th = normalizeCatTheme(stickerCatColors[c] || stickerCatColors.Default);
      return `<div class="stk-cat-edit-row">
        
        <div class="stk-cat-edit-cols">
          <label class="stk-col-inp">
            <span>Background</span>
            <input type="color" value="${esc(th.bg)}" onchange="updateCatColor('${esc(c)}', 'bg', this.value)" />
            <input type="text" value="${esc(th.bg)}" placeholder="#HEX / CMYK" title="Enter #HEX, rgb(r,g,b) or cmyk(c,m,y,k)" onchange="updateCatColorText('${esc(c)}', 'bg', this)" />
          </label>
          <label class="stk-col-inp">
            <span>Text/QR</span>
            <input type="color" value="${esc(th.ink)}" onchange="updateCatColor('${esc(c)}', 'ink', this.value)" />
            <input type="text" value="${esc(th.ink)}" placeholder="#HEX / CMYK" title="Enter #HEX, rgb(r,g,b) or cmyk(c,m,y,k)" onchange="updateCatColorText('${esc(c)}', 'ink', this)" />
          </label>
          <span class="muted-sm mono" style="font-size:0.65rem;">CMYK: ${esc(hexToCmykString(th.ink))}</span>
        </div>
      </div>`;
    }).join("")}</div>`;
  }
}

function toggleCatColorEditor() {
  $("stk-cat-editor")?.classList.toggle("hidden");
}

function updateCatColor(cat, part, hex) {
  const cur = normalizeCatTheme(stickerCatColors[cat] || stickerCatColors.Default);
  stickerCatColors[cat] = { ...cur, [part]: hex };
  renderCategorySwatches();
  if (activeStickerPane === "sheet") renderBigSheetPreview();
  else updateStickerPreview();
}

function updateCatColorText(cat, part, inputEl) {
  const parsed = parseAnyColorInput(inputEl.value);
  if (!parsed) {
    showToast("Invalid color! Use #HEX, rgb(r,g,b), or cmyk(c,m,y,k).", "error");
    return;
  }
  updateCatColor(cat, part, parsed);
}

function updateDigitalPassCountBadge() {
  const cnt = document.querySelectorAll(".dp-field-cb:checked").length + (($("dp-aadhaar")?.value || "HIDDEN") !== "HIDDEN" ? 1 : 0);
  if ($("dp-count-badge")) $("dp-count-badge").textContent = `${cnt} active`;
}

async function loadStickerPolicyOnce() {
  if (stickerPolicyLoaded) return;
  stickerPolicyLoaded = true;
  try {
    const res = await apiFetch("/api/stickers/policy");
    if (res.category_colors && typeof res.category_colors === "object") {
      stickerCatColors = { ...stickerCatColors, ...res.category_colors };
    }
    if (Array.isArray(res.digital_pass_fields)) {
      const dpSet = new Set(res.digital_pass_fields);
      document.querySelectorAll(".dp-field-cb").forEach((cb) => { cb.checked = dpSet.has(cb.value); });
    }
    if (res.digital_pass_aadhaar && $("dp-aadhaar")) {
      $("dp-aadhaar").value = res.digital_pass_aadhaar;
    }
    if (res.digital_pass_url_mode && $("dp-url-mode")) {
      $("dp-url-mode").value = res.digital_pass_url_mode;
    }
    updateDigitalPassCountBadge();
    const p = res.policy;
    if (p && typeof p === "object") {
      if (p.colorMode) setStickerColorMode(p.colorMode);
      if (p.preset && $("stk-size-preset")) $("stk-size-preset").value = p.preset;
      if (p.width && $("stk-width")) $("stk-width").value = p.width;
      if (p.height && $("stk-height")) $("stk-height").value = p.height;
      if (p.margin != null && $("stk-margin")) $("stk-margin").value = p.margin;
      if (p.cols && $("stk-cols")) $("stk-cols").value = p.cols;
      if (p.qrMode && $("stk-qr-mode")) $("stk-qr-mode").value = p.qrMode;
      if (p.vehFmt && $("stk-veh-fmt")) $("stk-veh-fmt").value = p.vehFmt;
      if (p.headerText && $("stk-header-text")) $("stk-header-text").value = p.headerText;
      if (p.elementStyles) stickerElementStyles = { ...stickerElementStyles, ...p.elementStyles };
      onSlipModeChange(true);
      enhanceAllSelects($("tab-stickers") || document);
    }
  } catch {}
}

async function saveStickerPolicy() {
  const payloadPolicy = {
    colorMode: $("stk-color-mode")?.value || "COLOR",
    preset: $("stk-size-preset")?.value || "50x75",
    width: Number($("stk-width")?.value || 50),
    height: Number($("stk-height")?.value || 75),
    margin: Number($("stk-margin")?.value || 4),
    cols: $("stk-cols")?.value || "SINGLE",
    qrMode: $("stk-qr-mode")?.value || "COMPACT_ID",
    vehFmt: $("stk-veh-fmt")?.value || "COMPACT",
    headerText: $("stk-header-text")?.value || "NCRVS • KANPUR DEPOT",
    elementStyles: stickerElementStyles
  };
  const dpFields = Array.from(document.querySelectorAll(".dp-field-cb:checked")).map((cb) => cb.value);
  const dpAadhaar = $("dp-aadhaar")?.value || "HIDDEN";
  const dpUrlMode = $("dp-url-mode")?.value || "encrypted";
  try {
    await apiFetch("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({
        sticker_policy_json: JSON.stringify(payloadPolicy),
        sticker_category_colors_json: JSON.stringify(stickerCatColors),
        digital_pass_fields_json: JSON.stringify(dpFields),
        digital_pass_aadhaar: dpAadhaar,
        digital_pass_url_mode: dpUrlMode
      })
    });
    showToast("Sticker & Digital Pass settings saved!", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function loadStickersStudio() {
  try {
    await loadStickerPolicyOnce();
    const res = await apiFetch("/api/reports/directory");
    const users = res.users || [];
    const list = [];
    for (const u of users) {
      let extra = {};
      try { extra = JSON.parse(u.extra_data_json || "{}"); } catch { extra = {}; }
      for (const v of u.vehicles || []) {
        list.push({
          vehicle_id: v.id,
          vehicle_no: v.vehicle_no,
          vehicle_type: v.vehicle_type || "2W",
          category: v.category || extra.category || "Staff",
          pass_status: v.pass_status || "ACTIVE",
          user_id: u.id,
          full_name: u.full_name || "Rider",
          mobile: u.mobile || "",
          aadhaar_no: extra.aadhaar_no || "",
          dept: u.firm_name || u.department || u.designation || "Kanpur Depot",
          rider_photo: extra.rider_photo || "",
          digital_token: v.digital_token || "",
          qr_payload: `NCRVS:VEH:${v.vehicle_no}:U${u.id}`
        });
      }
    }
    stickerVehiclesCache = list;
    if (!selectedStickerVehNos.size && list.length) {
      list.slice(0, 4).forEach((item) => selectedStickerVehNos.add(item.vehicle_no));
    }
    if ($("sb-stickers-pill")) $("sb-stickers-pill").textContent = list.length;

    const catSel = $("stk-cat-filter");
    if (catSel) {
      const cats = Array.from(new Set(list.map((i) => i.category).filter(Boolean))).sort();
      catSel.innerHTML = `<option value="">Pick Category...</option>` + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    }
    renderCategorySwatches();
    renderStickerVehiclePicker();
    updateStickerPreview();
    if (activeStickerPane === "posters") renderGatePosterPreview();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function applyStickerSizePreset(val) {
  const map = {
    "100x75": [100, 75],
    "50x75": [50, 75],
    "50x50": [50, 50],
    "50x25": [50, 25],
    "100x50": [100, 50],
    "86x54": [86, 54],
    "75x100": [75, 100]
  };
  if (map[val]) {
    if ($("stk-width")) $("stk-width").value = map[val][0];
    if ($("stk-height")) $("stk-height").value = map[val][1];
    onSlipModeChange();
  }
}

function toggleMarginMode() {
  const uniform = !!$("stk-margin-uniform")?.checked;
  $("stk-margin-uni-wrap")?.classList.toggle("hidden", !uniform);
  $("stk-margin-4-wrap")?.classList.toggle("hidden", uniform);
  updateStickerPreview();
}

function getSafeMarginsVb(W, H) {
  const uniform = $("stk-margin-uniform") ? !!$("stk-margin-uniform").checked : true;
  const maxX = W * 0.35;
  const maxY = H * 0.35;
  if (uniform) {
    const m = Math.max(0, Math.min(25, Number($("stk-margin")?.value ?? 3))) * 10;
    return { t: Math.min(m, maxY), r: Math.min(m, maxX), b: Math.min(m, maxY), l: Math.min(m, maxX) };
  }
  return {
    t: Math.min(Math.max(0, Number($("stk-mt")?.value ?? 3)) * 10, maxY),
    r: Math.min(Math.max(0, Number($("stk-mr")?.value ?? 3)) * 10, maxX),
    b: Math.min(Math.max(0, Number($("stk-mb")?.value ?? 3)) * 10, maxY),
    l: Math.min(Math.max(0, Number($("stk-ml")?.value ?? 3)) * 10, maxX)
  };
}

function onStickerDimInput() {
  if ($("stk-size-preset")) {
    $("stk-size-preset").value = "CUSTOM";
    syncCustomSelect($("stk-size-preset"));
  }
  updateStickerPreview();
}

function choosePrintLayout(mode) {
  rollPreviewIndex = 0;
  $("stk-cols").value = mode;
  syncCustomSelect($("stk-cols"));
  onSlipModeChange();
  if (activeStickerPane === "sheet") renderBigSheetPreview();
}

function syncPrintLayout() {
  const dims = getStickerUnitDimsMm();
  $("layout-dimensions").textContent = dims.isSplit
    ? `${dims.w} × ${dims.h} mm · 2 × (${dims.halfW} × ${dims.halfH} mm)`
    : `${dims.w} × ${dims.h} mm · full label`;
  document.querySelectorAll("[data-layout]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.layout === dims.mode));
  });
}

function onSlipModeChange(skipPreview = false) {
  syncPrintLayout();
  const mode = $("stk-cols")?.value || "PAIR_SIDE";
  $("stk-pair-opts")?.classList.toggle("hidden", mode === "SINGLE");
  $("stk-rider-copy-wrap")?.classList.toggle("hidden", mode === "CLUB_2UP");
  if (!skipPreview) updateStickerPreview();
}

function toggleStyleCustomizer() {
  const body = $("style-customizer-body");
  const arrow = $("style-cust-arrow");
  if (!body) return;
  const hidden = body.classList.toggle("hidden");
  if (arrow) arrow.innerHTML = hidden ? "&#9654;" : "&#9660;";
}

function applyStickerStylePreset(preset) {
  if (preset === "sharp") {
    stickerElementStyles = JSON.parse(JSON.stringify(DEFAULT_ELEMENT_STYLES));
  } else if (preset === "bold") {
    stickerElementStyles.header = { ...stickerElementStyles.header, size_pt: 8.5, bold: true };
    stickerElementStyles.vehicle_no = { ...stickerElementStyles.vehicle_no, font: "Impact, 'Arial Black', sans-serif", size_pt: 13, bold: true };
    stickerElementStyles.rider_name = { ...stickerElementStyles.rider_name, size_pt: 9.5, bold: true };
  } else if (preset === "serif") {
    ["header", "vehicle_no", "rider_name", "details"].forEach((k) => {
      stickerElementStyles[k] = { ...stickerElementStyles[k], font: "Georgia, serif" };
    });
  } else if (preset === "mono") {
    ["header", "bike_id", "vehicle_no", "rider_name", "details"].forEach((k) => {
      stickerElementStyles[k] = { ...stickerElementStyles[k], font: "'Courier New', Courier, monospace" };
    });
  }
  selectStyleTarget(activeStyleTarget);
  updateStickerPreview();
}

function selectStyleTarget(target) {
  activeStyleTarget = target;
  document.querySelectorAll("#style-target-pills .role-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.stTarget === target);
  });
  const isQr = target === "qr";
  $("st-text-controls")?.classList.toggle("hidden", isQr);
  $("st-qr-controls")?.classList.toggle("hidden", !isQr);
  if (isQr) {
    const q = stickerElementStyles.qr;
    if ($("st-qr-size")) $("st-qr-size").value = q.size_mm;
    if ($("st-qr-ec")) $("st-qr-ec").value = q.ec;
    if ($("st-qr-color")) $("st-qr-color").value = q.color;
  } else {
    const s = stickerElementStyles[target] || DEFAULT_ELEMENT_STYLES.header;
    if ($("st-el-font")) $("st-el-font").value = s.font;
    if ($("st-el-size")) $("st-el-size").value = s.size_pt;
    if ($("st-el-color")) $("st-el-color").value = s.color;
    $("st-btn-bold")?.classList.toggle("active-fx", !!s.bold);
    $("st-btn-italic")?.classList.toggle("active-fx", !!s.italic);
    $("st-btn-upper")?.classList.toggle("active-fx", !!s.uppercase);
    $("st-btn-border")?.classList.toggle("active-fx", !!s.border);
  }
}

function patchActiveStyle(patch) {
  if (activeStyleTarget === "qr") return;
  stickerElementStyles[activeStyleTarget] = { ...stickerElementStyles[activeStyleTarget], ...patch };
  updateStickerPreview();
}

function stepActiveFontSize(delta) {
  const cur = Number(stickerElementStyles[activeStyleTarget]?.size_pt || 8);
  const next = Math.max(5, Math.min(28, cur + delta));
  if ($("st-el-size")) $("st-el-size").value = next;
  patchActiveStyle({ size_pt: next });
}

function toggleActiveStyleBool(prop) {
  const cur = !!stickerElementStyles[activeStyleTarget]?.[prop];
  patchActiveStyle({ [prop]: !cur });
  selectStyleTarget(activeStyleTarget);
}

function resetActiveStyleElement() {
  stickerElementStyles[activeStyleTarget] = { ...DEFAULT_ELEMENT_STYLES[activeStyleTarget] };
  selectStyleTarget(activeStyleTarget);
  updateStickerPreview();
}

function patchQrStyle(patch) {
  stickerElementStyles.qr = { ...stickerElementStyles.qr, ...patch };
  updateStickerPreview();
}

function stepQrSize(delta) {
  const cur = Number(stickerElementStyles.qr?.size_mm || 26);
  const next = Math.max(12, Math.min(50, cur + delta));
  if ($("st-qr-size")) $("st-qr-size").value = next;
  patchQrStyle({ size_mm: next });
}

function formatStickerVehNo(vehNo, fmt) {
  const clean = String(vehNo || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
  if (fmt === "COMPACT") return clean;
  const m = clean.match(/^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/);
  if (!m) return clean;
  if (fmt === "RTO_3") return `${m[1]}${m[2]} ${m[3]} ${m[4]}`;
  if (fmt === "RTO_4") return `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  if (fmt === "DASH") return `${m[1]}${m[2]}-${m[3]}-${m[4]}`;
  return clean;
}

function formatStickerAadhaar(raw, mode) {
  const d = String(raw || "").replace(/\D/g, "");
  if (!d || mode === "HIDDEN") return "";
  if (mode === "FULL") return d;
  return d.length >= 4 ? `XXXX-XXXX-${d.slice(-4)}` : "XXXX-XXXX";
}

function buildStickerQrPayload(item) {
  const qrMode = $("stk-qr-mode")?.value || "RICH_TEXT";
  if (qrMode === "COMPACT_ID") return item.qr_payload;
  if (qrMode === "DIGITAL_URL") {
    const urlMode = $("dp-url-mode")?.value || "encrypted";
    const passVal = (urlMode === "encrypted" && item.digital_token) ? item.digital_token : item.vehicle_no;
    return `${window.location.origin}${window.location.pathname}?pass=${encodeURIComponent(passVal)}`;
  }
  const lines = [`NCRVS:${item.vehicle_no}`];
  if ($("qf-veh")?.checked) lines.push(`VEH: ${item.vehicle_no} (${item.vehicle_type})`);
  if ($("qf-rider")?.checked) lines.push(`NAME: ${item.full_name}`);
  if ($("qf-cat")?.checked) lines.push(`CAT: ${item.category}`);
  if ($("qf-dept")?.checked) lines.push(`DEPT: ${item.dept}`);
  if ($("qf-mobile")?.checked && item.mobile) lines.push(`MOB: ${item.mobile}`);
  const aad = formatStickerAadhaar(item.aadhaar_no, $("qf-aadhaar")?.value || "HIDDEN");
  if (aad) lines.push(`AADHAAR: ${aad}`);
  return lines.join("\n");
}

function buildQrSvgPath(text, ecLevel, x, y, size, color = "#000000") {
  if (!window.qrcode) {
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" fill="none" stroke="${esc(color)}" stroke-width="2"/>`;
  }
  const tryOrder = [ecLevel || "M", "M", "L"];
  let qr = null;
  for (const lv of tryOrder) {
    try {
      const q = window.qrcode(0, lv);
      q.addData(String(text || "NCRVS"));
      q.make();
      qr = q;
      break;
    } catch {}
  }
  if (!qr) return "";
  const count = qr.getModuleCount();
  const cell = size / (count + 8);
  const parts = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        const px = (x + (c + 4) * cell).toFixed(2);
        const py = (y + (r + 4) * cell).toFixed(2);
        const cw = (cell + 0.06).toFixed(2);
        parts.push(`M${px},${py}h${cw}v${cw}h-${cw}z`);
      }
    }
  }
  return `<path d="${parts.join("")}" fill="${esc(color)}"/>`;
}

function getSelectedStickerItems() {
  return stickerVehiclesCache.filter((i) => selectedStickerVehNos.has(i.vehicle_no));
}

function renderStickerVehiclePicker() {
  const host = $("stk-vehicle-list");
  if (!host) return;
  const q = ($("stk-search")?.value || "").trim().toLowerCase();
  const filtered = stickerVehiclesCache.filter((item) => !q ||
    item.vehicle_no.toLowerCase().includes(q) ||
    item.full_name.toLowerCase().includes(q) ||
    item.dept.toLowerCase().includes(q) ||
    item.category.toLowerCase().includes(q)
  );
  if ($("stk-sel-count")) $("stk-sel-count").textContent = selectedStickerVehNos.size;
  if ($("dl-zip-count")) $("dl-zip-count").textContent = selectedStickerVehNos.size;
  if (!filtered.length) {
    host.innerHTML = `<div class="muted-sm">No registered vehicles found.</div>`;
    return;
  }
  host.innerHTML = filtered.map((item) => {
    const chk = selectedStickerVehNos.has(item.vehicle_no) ? "checked" : "";
    const col = getCategoryColor(item.category);
    return `<label class="stk-veh-item">
      <input type="checkbox" ${chk} onchange="toggleStickerVehicle('${esc(item.vehicle_no)}', this.checked)" />
      <span class="stk-cat-dot" style="background:${esc(col)};"></span>
      <div class="stk-veh-meta">
        <strong class="mono">${esc(item.vehicle_no)}</strong> <span>(${esc(item.vehicle_type)} &bull; ${esc(item.category)})</span>
        <div class="muted-sm">${esc(item.full_name)} &bull; ${esc(item.dept)}</div>
      </div>
    </label>`;
  }).join("");
}

function toggleStickerVehicle(vehNo, checked) {
  if (checked) selectedStickerVehNos.add(vehNo);
  else selectedStickerVehNos.delete(vehNo);
  if ($("stk-sel-count")) $("stk-sel-count").textContent = selectedStickerVehNos.size;
  if ($("dl-zip-count")) $("dl-zip-count").textContent = selectedStickerVehNos.size;
  if (activeStickerPane === "sheet") renderBigSheetPreview();
  else updateStickerPreview();
}

function selectAllStickers(selectAll) {
  selectedStickerVehNos.clear();
  if (selectAll) stickerVehiclesCache.forEach((i) => selectedStickerVehNos.add(i.vehicle_no));
  renderStickerVehiclePicker();
  if (activeStickerPane === "sheet") renderBigSheetPreview();
  else updateStickerPreview();
}

function selectStickersByCategory(cat) {
  if (!cat) return;
  selectedStickerVehNos.clear();
  stickerVehiclesCache.filter((i) => i.category === cat).forEach((i) => selectedStickerVehNos.add(i.vehicle_no));
  renderStickerVehiclePicker();
  if (activeStickerPane === "sheet") renderBigSheetPreview();
  else updateStickerPreview();
}

function getStickerUnitDimsMm() {
  const rawW = Math.max(15, Math.min(300, Number($("stk-width")?.value || 100)));
  const rawH = Math.max(15, Math.min(300, Number($("stk-height")?.value || 75)));
  const mode = $("stk-cols")?.value || "PAIR_SIDE";
  if (mode === "PAIR_SIDE" || mode === "CLUB_2UP") {
    return { w: rawW, h: rawH, halfW: rawW / 2, halfH: rawH, isSplit: true, splitDir: "SIDE", mode };
  }
  if (mode === "PAIR_STACK") {
    return { w: rawW, h: rawH, halfW: rawW, halfH: rawH / 2, isSplit: true, splitDir: "STACK", mode };
  }
  return { w: rawW, h: rawH, halfW: rawW, halfH: rawH, isSplit: false, splitDir: "NONE", mode };
}

function toggleStkAccordion(bodyId, triggerBtn) {
  const body = $(bodyId);
  if (!body) return;
  const isHidden = body.classList.toggle("hidden");
  triggerBtn?.classList.toggle("open", !isHidden);
}

function updateStickerFieldCountBadges() {
  const pfIds = ["pf-header", "pf-bike-id", "pf-veh", "pf-rider", "pf-dept", "pf-cat", "pf-mobile", "pf-photo"];
  const qfIds = ["qf-veh", "qf-rider", "qf-cat", "qf-dept", "qf-mobile"];
  const pfCnt = pfIds.filter((id) => $(id)?.checked).length + (($("pf-aadhaar")?.value || "HIDDEN") !== "HIDDEN" ? 1 : 0);
  const qfCnt = qfIds.filter((id) => $(id)?.checked).length + (($("qf-aadhaar")?.value || "HIDDEN") !== "HIDDEN" ? 1 : 0);
  if ($("pf-count-badge")) $("pf-count-badge").textContent = `${pfCnt} active`;
  if ($("qf-count-badge")) $("qf-count-badge").textContent = `${qfCnt} active`;
}

function renderStickerHalfSvg(item, W, H, halfRole = "") {
  const m = getSafeMarginsVb(W, H);
  const innerW = Math.max(60, W - m.l - m.r);
  const cx = m.l + innerW / 2;
  const st = stickerElementStyles;
  const isColor = ($("stk-color-mode")?.value || "COLOR") !== "BW";
  const catTheme = getCategoryTheme(item.category);
  const catColor = catTheme.ink;
  const slipBg = isColor ? catTheme.bg : "#ffffff";
  const headerText = $("stk-header-text")?.value.trim() || "NCRVS • KANPUR DEPOT";
  const riderCopyMode = $("stk-rider-copy-mode")?.value || "SAME";
  const isRiderHalf = halfRole === "RIDER";
  const compactRider = isRiderHalf && riderCopyMode === "COMPACT_ICARD";
  const fmtVeh = formatStickerVehNo(item.vehicle_no, $("stk-veh-fmt")?.value || "COMPACT");
  const aadPrint = formatStickerAadhaar(item.aadhaar_no, $("pf-aadhaar")?.value || "HIDDEN");

  const copyLabel = halfRole === "VEHICLE" ? "VEHICLE STICKER" : (halfRole === "RIDER" ? "RIDER / I-CARD COPY" : "");
  const tagSpace = copyLabel ? 26 : 0;

  const fitTextSize = (lines, desiredPt, isBold, isUpper, padPx = 14) => {
    let f = Math.max(10, desiredPt * 3.4);
    const maxChars = Math.max(...lines.map((l) => String(l || "").length), 1);
    const factor = (isBold ? 0.65 : 0.56) * (isUpper ? 1.06 : 1.0);
    const maxByWidth = Math.max(7, (innerW - padPx) / (maxChars * factor));
    return Math.min(f, maxByWidth);
  };

  const blocks = [];

  if ($("pf-header")?.checked) {
    const s = st.header;
    const hLines = headerText.includes("•") && W <= 550 ? headerText.split("•").map((x) => x.trim()).filter(Boolean) : [headerText];
    const finalHLines = hLines.map((l) => (s.uppercase ? l.toUpperCase() : l));
    const fSize = fitTextSize(finalHLines, s.size_pt || 7.5, s.bold, s.uppercase, 10);
    blocks.push({ id: "header", cfg: s, fSize, lineH: fSize * 1.24, lines: finalHLines });
  }

  const qrPrefVb = Number(st.qr?.size_mm || 26) * 10;
  blocks.push({ id: "qr", qrSize: Math.min(innerW * 0.84, qrPrefVb) });

  if ($("pf-bike-id")?.checked) {
    const s = st.bike_id;
    const idLines = [`NCR-${item.vehicle_type}-${String(item.vehicle_id || item.user_id).padStart(3, "0")}`];
    const fSize = fitTextSize(idLines, s.size_pt || 7, s.bold, s.uppercase, 12);
    blocks.push({ id: "bike_id", cfg: s, fSize, lineH: fSize * 1.2, lines: idLines });
  }

  if ($("pf-veh")?.checked) {
    const s = st.vehicle_no;
    const vLines = [s.uppercase ? fmtVeh.toUpperCase() : fmtVeh];
    const fSize = fitTextSize(vLines, s.size_pt || 11, s.bold, s.uppercase, 22);
    blocks.push({ id: "vehicle_no", cfg: s, fSize, lineH: fSize * 1.25, lines: vLines });
  }

  if ($("pf-rider")?.checked) {
    const s = st.rider_name;
    const nm = s.uppercase ? (item.full_name || "").toUpperCase() : (item.full_name || "");
    const rLines = [nm.slice(0, 28)];
    const fSize = fitTextSize(rLines, s.size_pt || 8.5, s.bold, s.uppercase, 12);
    blocks.push({ id: "rider_name", cfg: s, fSize, lineH: fSize * 1.22, lines: rLines });
  }

  const detLines = [];
  if ($("pf-dept")?.checked && !compactRider && item.dept) detLines.push(`Dept: ${item.dept.slice(0, 24)}`);
  if ($("pf-cat")?.checked && item.category) detLines.push(item.category);
  if ($("pf-mobile")?.checked && !compactRider && item.mobile) detLines.push(`Mob: ${item.mobile}`);
  if (aadPrint && !compactRider) detLines.push(`UID: ${aadPrint}`);
  if (detLines.length) {
    const s = { ...st.details, border: true };
    const fSize = fitTextSize(detLines, s.size_pt || 7, s.bold, s.uppercase, 10);
    blocks.push({ id: "details", cfg: s, fSize, lineH: fSize * 1.26, lines: detLines });
  }

  const calcBlockH = (b, sc) => {
    if (b.id === "qr") return b.qrSize * sc;
    let h = b.lines.length * b.lineH * sc;
    if (b.cfg?.border) h += (b.id === "header" ? 8 : b.id === "details" ? 10 : 14) * sc;
    return h;
  };

  const gapBase = 10;
  const availH = Math.max(80, H - m.t - m.b - tagSpace);
  const rawTotal = blocks.reduce((acc, b) => acc + calcBlockH(b, 1), 0) + Math.max(0, blocks.length - 1) * gapBase;
  const scale = rawTotal > availH ? Math.max(0.4, availH / rawTotal) : Math.min(1.12, availH / Math.max(rawTotal, 1));
  const gap = gapBase * scale;
  const scaledTotal = blocks.reduce((acc, b) => acc + calcBlockH(b, scale), 0) + Math.max(0, blocks.length - 1) * gap;

  let y = m.t + tagSpace + Math.max(0, (availH - scaledTotal) / 2);
  const out = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${esc(slipBg)}"/>`];
  const frameStroke = isColor ? catColor : "#0f172a";
  out.push(`<rect x="2.5" y="2.5" width="${W - 5}" height="${H - 5}" rx="8" fill="none" stroke="${esc(frameStroke)}" stroke-width="${isColor ? "3.5" : "2.5"}"/>`);

  if (copyLabel) {
    const lblSize = Math.min(11, (innerW - 14) / (copyLabel.length * 0.62));
    out.push(`<rect x="${m.l}" y="${(m.t * 0.45).toFixed(1)}" width="${innerW.toFixed(1)}" height="17" rx="4" fill="${esc(frameStroke)}"/>`);
    out.push(`<text x="${cx}" y="${(m.t * 0.45 + 12.2).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${lblSize.toFixed(1)}" font-weight="bold" fill="#ffffff">${esc(copyLabel)}</text>`);
  }

  const payload = buildStickerQrPayload(item);
  const ec = st.qr?.ec && st.qr.ec !== "AUTO" ? st.qr.ec : "L";
  const qrInk = isColor ? (st.qr?.color && st.qr.color !== "#000000" ? st.qr.color : catColor) : "#000000";

  for (const b of blocks) {
    const bh = calcBlockH(b, scale);
    if (b.id === "qr") {
      const qSz = Math.min(innerW * 0.88, b.qrSize * scale);
      const qx = m.l + (innerW - qSz) / 2;
      if (isColor && getContrastRatio(qrInk, slipBg) < 3.5) {
        out.push(`<rect x="${(qx - 5).toFixed(1)}" y="${(y - 5).toFixed(1)}" width="${(qSz + 10).toFixed(1)}" height="${(qSz + 10).toFixed(1)}" rx="6" fill="#ffffff"/>`);
      }
      out.push(buildQrSvgPath(payload, ec, qx, y, qSz, qrInk));
    } else {
      const fSz = b.fSize * scale;
      const lh = b.lineH * scale;
      const rawClr = isColor ? (b.cfg.color && b.cfg.color !== DEFAULT_ELEMENT_STYLES[b.id]?.color ? b.cfg.color : catColor) : "#000000";
      const clr = rawClr;
      const strokeClr = isColor ? catColor : "#000000";
      const fw = b.cfg.bold ? "bold" : "normal";
      const fs = b.cfg.italic ? "italic" : "normal";
      const ff = esc(b.cfg.font || "Arial, sans-serif");

      let textY = y;
      if ((b.id === "vehicle_no" || b.id === "bike_id" || b.id === "rider_name") && b.cfg.border) {
        out.push(`<rect x="${m.l}" y="${y.toFixed(1)}" width="${innerW.toFixed(1)}" height="${bh.toFixed(1)}" rx="7" fill="none" stroke="${esc(strokeClr)}" stroke-width="2.6"/>`);
        textY += 7 * scale;
      } else if (b.id === "details" && b.cfg.border) {
        out.push(`<line x1="${m.l}" y1="${y.toFixed(1)}" x2="${W - m.r}" y2="${y.toFixed(1)}" stroke="${esc(strokeClr)}" stroke-width="1.8"/>`);
        textY += 7 * scale;
      }

      for (let li = 0; li < b.lines.length; li++) {
        const baseY = textY + li * lh + fSz * 0.86;
        out.push(`<text x="${cx}" y="${baseY.toFixed(1)}" text-anchor="middle" font-family="${ff}" font-size="${fSz.toFixed(1)}" font-weight="${fw}" font-style="${fs}" fill="${esc(clr)}">${esc(b.lines[li])}</text>`);
      }

      if (b.id === "header" && b.cfg.border) {
        const lineY = y + bh - 2;
        out.push(`<line x1="${m.l}" y1="${lineY.toFixed(1)}" x2="${W - m.r}" y2="${lineY.toFixed(1)}" stroke="${esc(strokeClr)}" stroke-width="2.2"/>`);
      }
    }
    y += bh + gap;
  }

  return out.join("");
}

function buildStickerInnerSvg(item, qrOnly = false, secondItem = null) {
  if (qrOnly) {
    const isColor = ($("stk-color-mode")?.value || "COLOR") !== "BW";
    const th = getCategoryTheme(item.category);
    const qrInk = isColor ? (stickerElementStyles.qr?.color && stickerElementStyles.qr.color !== "#000000" ? stickerElementStyles.qr.color : th.ink) : "#000000";
    const ec = stickerElementStyles.qr?.ec || "L";
    return {
      wMm: 50, hMm: 50, vbW: 500, vbH: 500,
      inner: `<rect x="0" y="0" width="500" height="500" fill="${esc(th.bg)}"/>` + buildQrSvgPath(buildStickerQrPayload(item), ec, 35, 35, 430, qrInk)
    };
  }

  const dims = getStickerUnitDimsMm();
  const fullW = Math.round(dims.w * 10);
  const fullH = Math.round(dims.h * 10);
  const halfW = Math.round(dims.halfW * 10);
  const halfH = Math.round(dims.halfH * 10);

  if (!dims.isSplit) {
    return { wMm: dims.w, hMm: dims.h, vbW: fullW, vbH: fullH, inner: renderStickerHalfSvg(item, fullW, fullH, "") };
  }

  const isClub = dims.mode === "CLUB_2UP";
  const leftRole = isClub ? "" : "VEHICLE";
  const rightRole = isClub ? "" : "RIDER";
  const leftHalf = renderStickerHalfSvg(item, halfW, halfH, leftRole);
  const rightTarget = (isClub && secondItem) ? secondItem : (isClub ? null : item);
  const rightHalf = rightTarget
    ? renderStickerHalfSvg(rightTarget, halfW, halfH, rightRole)
    : `<rect x="0" y="0" width="${halfW}" height="${halfH}" fill="#f8fafc"/><text x="${halfW / 2}" y="${halfH / 2}" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" fill="#94a3b8">Empty Slot</text>`;
  const showTear = !!$("stk-tear-line")?.checked;
  const parts = [leftHalf];

  if (dims.splitDir === "SIDE") {
    parts.push(`<g transform="translate(${halfW},0)">${rightHalf}</g>`);
    if (showTear) {
      parts.push(`<line x1="${halfW}" y1="12" x2="${halfW}" y2="${halfH - 12}" stroke="#475569" stroke-width="2.4" stroke-dasharray="10,8"/>`);
      parts.push(`<rect x="${halfW - 18}" y="${halfH / 2 - 11}" width="36" height="22" rx="5" fill="#ffffff" stroke="#94a3b8" stroke-width="1.5"/>`);
      parts.push(`<text x="${halfW}" y="${halfH / 2 + 4}" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold" fill="#334155">CUT</text>`);
    }
    return { wMm: dims.w, hMm: dims.h, vbW: fullW, vbH: fullH, inner: parts.join("") };
  } else {
    parts.push(`<g transform="translate(0,${halfH})">${rightHalf}</g>`);
    if (showTear) {
      parts.push(`<line x1="12" y1="${halfH}" x2="${halfW - 12}" y2="${halfH}" stroke="#475569" stroke-width="2.4" stroke-dasharray="10,8"/>`);
      parts.push(`<rect x="${halfW / 2 - 22}" y="${halfH - 11}" width="44" height="22" rx="5" fill="#ffffff" stroke="#94a3b8" stroke-width="1.5"/>`);
      parts.push(`<text x="${halfW / 2}" y="${halfH + 4}" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" font-weight="bold" fill="#334155">CUT</text>`);
    }
    return { wMm: dims.w, hMm: dims.h, vbW: fullW, vbH: fullH, inner: parts.join("") };
  }
}

function buildStickerUnitsList(items) {
  const mode = $("stk-cols")?.value || "PAIR_SIDE";
  if (mode === "CLUB_2UP") {
    const units = [];
    for (let i = 0; i < items.length; i += 2) {
      units.push({ primary: items[i], secondary: items[i + 1] || null, label: items[i + 1] ? `${items[i].vehicle_no} + ${items[i + 1].vehicle_no}` : items[i].vehicle_no });
    }
    return units;
  }
  return items.map((it) => ({ primary: it, secondary: null, label: it.vehicle_no }));
}

function buildStickerStandaloneSvg(item, qrOnly = false, secondItem = null) {
  const u = buildStickerInnerSvg(item, qrOnly, secondItem);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${u.wMm}mm" height="${u.hMm}mm" viewBox="0 0 ${u.vbW} ${u.vbH}">${u.inner}</svg>`;
}

let rollPreviewIndex = 0;
function moveRollPreview(direction) {
  rollPreviewIndex += direction;
  renderStickerPreviewImmediate();
}
let stickerPreviewTimer = null;
function updateStickerPreview() {
  syncPrintLayout();
  updateStickerFieldCountBadges();
  clearTimeout(stickerPreviewTimer);
  stickerPreviewTimer = setTimeout(renderStickerPreviewImmediate, 35);
}

function renderStickerPreviewImmediate() {
  const host = $("sticker-preview-host");
  const meta = $("stk-preview-meta");
  if (!host) return;
  const items = getSelectedStickerItems();
  const dims = getStickerUnitDimsMm();
  const slipMode = $("stk-cols")?.value || "PAIR_SIDE";
  const qrOnly = ($("dl-scope")?.value || "SLIP") === "QR_ONLY";
  const units = qrOnly ? items.map((it) => ({ primary: it, secondary: null, label: it.vehicle_no })) : buildStickerUnitsList(items);

  rollPreviewIndex = Math.max(0, Math.min(rollPreviewIndex, units.length - 1));
  $("roll-prev").disabled = rollPreviewIndex === 0;
  $("roll-next").disabled = rollPreviewIndex + 1 >= units.length;
  $("roll-page").textContent = units.length ? `Label ${rollPreviewIndex + 1} of ${units.length}` : "No labels";
  if (meta) meta.textContent = `${items.length} vehicles selected · ${units.length} physical labels`;
  if ($("dl-zip-count")) $("dl-zip-count").textContent = units.length;
  if (!units.length) {
    host.innerHTML = `<div class="muted-sm" style="padding:2rem;text-align:center;">Select one or more vehicles on the left to preview printable QR stickers.</div>`;
    return;
  }

  host.innerHTML = `<div class="sticker-sheet-grid">${units.slice(rollPreviewIndex, rollPreviewIndex + 1).map((u) => {
    const svg = buildStickerStandaloneSvg(u.primary, qrOnly, u.secondary);
    return `<div class="sticker-card-wrap">
      <div class="sticker-label" style="width:${qrOnly ? 50 : dims.w}mm;height:${qrOnly ? 50 : dims.h}mm;">${svg}</div>
      <div class="sticker-dl-bar">
        <button type="button" class="btn-ghost-sm" onclick="downloadSingleSticker('${esc(u.primary.vehicle_no)}','png')">PNG</button>
        <button type="button" class="btn-ghost-sm" onclick="downloadSingleSticker('${esc(u.primary.vehicle_no)}','jpg')">JPG</button>
        <button type="button" class="btn-ghost-sm" onclick="downloadSingleSticker('${esc(u.primary.vehicle_no)}','svg')">SVG</button>
      </div>
    </div>`;
  }).join("")}</div>`;
}

function svgToRasterDataUrl(svgString, wPx, hPx, fmt = "png") {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = wPx;
      canvas.height = hPx;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, wPx, hPx);
      ctx.drawImage(img, 0, 0, wPx, hPx);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL(fmt === "jpg" ? "image/jpeg" : "image/png", 0.96));
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

async function downloadSingleSticker(vehNo, fmt = "png") {
  const item = stickerVehiclesCache.find((i) => i.vehicle_no === vehNo);
  if (!item) return;
  const qrOnly = ($("dl-scope")?.value || "SLIP") === "QR_ONLY";
  const unit = buildStickerUnitsList(getSelectedStickerItems()).find(u => u.primary.vehicle_no === vehNo);
  const svg = buildStickerStandaloneSvg(item, qrOnly, unit?.secondary);
  if (fmt === "svg") {
    const blob = new Blob([svg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${vehNo}_QR.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return;
  }
  const dims = getStickerUnitDimsMm();
  const dpiScale = 11.811; // 300 DPI
  const wPx = Math.round((qrOnly ? 50 : dims.w) * dpiScale);
  const hPx = Math.round((qrOnly ? 50 : dims.h) * dpiScale);
  const dataUrl = await svgToRasterDataUrl(svg, wPx, hPx, fmt);
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = `${vehNo}_QR.${fmt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function printStickers() {
  const items = getSelectedStickerItems();
  if (!items.length) { showToast("Select at least one vehicle.", "error"); return; }
  const dims = getStickerUnitDimsMm();
  const units = buildStickerUnitsList(items);

  const printArea = $("print-area");
  printArea.className = "";
  printArea.innerHTML = units.map((u) => {
    return `<div class="print-label page-break-single" style="width:${dims.w}mm;height:${dims.h}mm;">${buildStickerStandaloneSvg(u.primary, false, u.secondary)}</div>`;
  }).join("");

  let styleEl = $("stk-dynamic-page-style");
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "stk-dynamic-page-style";
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@page { size: ${dims.w}mm ${dims.h}mm; margin: 0; }`;
  setTimeout(() => window.print(), 100);
}

async function downloadBulkZip() {
  const items = getSelectedStickerItems();
  if (!items.length) { showToast("Select at least one vehicle.", "error"); return; }
  const fmt = $("dl-zip-fmt")?.value || "png";
  const qrOnly = ($("dl-scope")?.value || "SLIP") === "QR_ONLY";
  const dims = getStickerUnitDimsMm();
  const wMm = qrOnly ? 50 : dims.w;
  const hMm = qrOnly ? 50 : dims.h;
  const dpi = Number($("sh-dpi")?.value || 300);
  const dpiScale = dpi / 25.4;
  const wPx = Math.round(wMm * dpiScale);
  const hPx = Math.round(hMm * dpiScale);
  const units = qrOnly ? items.map((it) => ({ primary: it, secondary: null, label: it.vehicle_no })) : buildStickerUnitsList(items);

  if (fmt === "pdf-single") {
    if (!window.jspdf?.jsPDF) { showToast("PDF library loading.", "error"); return; }
    const orient = wMm > hMm ? "l" : "p";
    const doc = new window.jspdf.jsPDF({ orientation: orient, unit: "mm", format: [wMm, hMm] });
    for (let idx = 0; idx < units.length; idx++) {
      if (idx > 0) doc.addPage([wMm, hMm], orient);
      const dataUrl = await svgToRasterDataUrl(buildStickerStandaloneSvg(units[idx].primary, qrOnly, units[idx].secondary), wPx, hPx, "png");
      doc.addImage(dataUrl, "PNG", 0, 0, wMm, hMm);
    }
    doc.save(`NCRVS_Thermal_Stickers_${getISTParts(new Date()).date}.pdf`);
    showToast("Thermal 1/page PDF downloaded!", "success");
    return;
  }

  if (!window.JSZip) { showToast("ZIP library loading.", "error"); return; }
  const zip = new window.JSZip();
  for (let idx = 0; idx < units.length; idx++) {
    const u = units[idx];
    const svg = buildStickerStandaloneSvg(u.primary, qrOnly, u.secondary);
    const dataUrl = await svgToRasterDataUrl(svg, wPx, hPx, fmt);
    zip.file(`${String(idx + 1).padStart(2, "0")}_${u.label.replace(/[^a-zA-Z0-9_-]/g, "_")}.${fmt}`, dataUrl.split(",")[1], { base64: true });
  }
  const blob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `NCRVS_Stickers_${fmt.toUpperCase()}_${getISTParts(new Date()).date}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Bulk ${fmt.toUpperCase()} ZIP downloaded!`, "success");
}

// ==================== BIG SHEET (A4 / A3 / 12x18 / CUSTOM UHD VINYL PRESS) ====================
function onSheetSizeChange() {
  const size = $("sh-page-size")?.value || "A4";
  $("sh-custom-dims")?.classList.toggle("hidden", size !== "CUSTOM");
  renderBigSheetPreview();
}

function getBigSheetDims() {
  const size = $("sh-page-size")?.value || "A4";
  const orient = $("sh-orient")?.value || "P";
  const map = { A4: [210, 297], A3: [297, 420], "12x18": [305, 457], "13x19": [330, 483], LETTER: [216, 279] };
  let [pw, ph] = size === "CUSTOM"
    ? [Math.max(50, Number($("sh-custom-w")?.value || 305)), Math.max(50, Number($("sh-custom-h")?.value || 457))]
    : (map[size] || [210, 297]);
  if (orient === "L") [pw, ph] = [ph, pw];
  return { pw, ph, size, orient };
}

let sheetIndex = 0;
let allSheets = [];
function moveSheet(delta) {
  sheetIndex = Math.max(0, sheetIndex + delta);
  renderBigSheetPreview();
}
let activeBigSheetSvg = "";
function renderBigSheetPreview() {
  const host = $("sh-preview-host");
  const info = $("sh-fit-info");
  if (!host) return;
  const { pw, ph } = getBigSheetDims();
  const margin = Math.max(0, Number($("sh-margin")?.value ?? 6));
  const gap = Math.max(0, Number($("sh-gap")?.value ?? 3));
  const dims = getStickerUnitDimsMm();
  const wMm = dims.w;
  const hMm = dims.h;
  const autoCols = Math.max(0, Math.floor((pw - margin * 2 + gap) / (wMm + gap)));
  const autoRows = Math.max(0, Math.floor((ph - margin * 2 + gap) / (hMm + gap)));
  const cols = Math.min(autoCols, Math.max(0, Math.floor(Number($("sh-cols-ovr").value))) || autoCols);
  const rows = Math.min(autoRows, Math.max(0, Math.floor(Number($("sh-rows-ovr").value))) || autoRows);
  const perPage = cols * rows;
  const items = getSelectedStickerItems();
  const groups = new Map();
  for (const item of items) {
    const key = $("sh-group-cat").checked ? item.category : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  let units = Array.from(groups.values()).flatMap(buildStickerUnitsList);
  if ($("sh-repeat-one").checked && units.length) units = Array(perPage).fill(units[0]);
  const pages = [];
  let slots = [];
  let previousCategory;
  for (const unit of units) {
    if (!perPage) break;
    if ($("sh-cat-row-break").checked && previousCategory !== unit.primary.category) {
      while (slots.length % cols) slots.push(null);
    }
    if (slots.length === perPage) { pages.push(slots); slots = []; }
    slots.push(unit);
    previousCategory = unit.primary.category;
  }
  if (slots.length) pages.push(slots);
  sheetIndex = Math.min(sheetIndex, Math.max(0, pages.length - 1));
  $("sheet-prev").disabled = sheetIndex === 0;
  $("sheet-next").disabled = sheetIndex + 1 >= pages.length;
  $("sheet-number").textContent = pages.length ? `Sheet ${sheetIndex + 1} of ${pages.length}` : "No sheets";
  info.textContent = `${pw} × ${ph} mm  ·  ${cols} columns × ${rows} rows  ·  ${units.length} labels`;
  if (!pages.length) {
    activeBigSheetSvg = "";
    allSheets = [];
    host.textContent = perPage ? "Select vehicles in Roll labels." : "Label exceeds the printable area. Change the sheet size or margins.";
    return;
  }
  const vbW = pw * 10;
  const vbH = ph * 10;
  const showCut = !!$("sh-cut-border")?.checked;
  allSheets = pages.map(page => {
    const parts = [`<rect width="${vbW}" height="${vbH}" fill="white"/>`];
    page.forEach((unit, slot) => {
      if (!unit) return;
      const x = (margin + (slot % cols) * (wMm + gap)) * 10;
      const y = (margin + Math.floor(slot / cols) * (hMm + gap)) * 10;
      const label = buildStickerInnerSvg(unit.primary, false, unit.secondary);
      parts.push(`<g transform="translate(${x},${y})">${label.inner}</g>`);
      if (showCut) parts.push(`<rect x="${x}" y="${y}" width="${label.vbW}" height="${label.vbH}" fill="none" stroke="#777" stroke-dasharray="6 6"/>`);
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}mm" height="${ph}mm" viewBox="0 0 ${vbW} ${vbH}">${parts.join("")}</svg>`;
  });
  activeBigSheetSvg = allSheets[sheetIndex];
  host.innerHTML = `<div class="sh-svg-preview">${activeBigSheetSvg}</div>`;
}

// Canvas encoders default to screen density. Supply the physical print density
// as a PNG pHYs chunk or a JPEG JFIF density record.
function sheetRasterBlob(dataUrl, dpi, format) {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), ch => ch.charCodeAt(0));
  if (format === "jpg") {
    const jfif = Uint8Array.of(255,224,0,16,74,70,73,70,0,1,1,1,dpi >> 8,dpi & 255,dpi >> 8,dpi & 255,0,0);
    const existing = bytes[2] === 255 && bytes[3] === 224 && bytes[6] === 74;
    const offset = existing ? 4 + (bytes[4] << 8) + bytes[5] : 2;
    return new Blob([bytes.slice(0,2), jfif, bytes.slice(offset)], {type:"image/jpeg"});
  }
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([112,72,89,115], 4);
  view.setUint32(8, Math.round(dpi / 0.0254));
  view.setUint32(12, Math.round(dpi / 0.0254));
  chunk[16] = 1;
  let crc = -1;
  for (const byte of chunk.slice(4,17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(17, ~crc);
  const parts = [bytes.slice(0,33), chunk];
  const source = new DataView(bytes.buffer);
  for (let pos = 33; pos < bytes.length;) {
    const end = pos + 12 + source.getUint32(pos);
    if (source.getUint32(pos + 4) !== 0x70485973) parts.push(bytes.subarray(pos, end));
    pos = end;
  }
  return new Blob(parts, {type:"image/png"});
}

async function downloadSheetExport(fmt) {
  if (!activeBigSheetSvg) { showToast("Sheet not ready.", "error"); return; }
  if (fmt === "svg") {
    const blob = new Blob([activeBigSheetSvg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `NCRVS_Sheet_${sheetIndex + 1}_Vector_${getISTParts(new Date()).date}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Vector SVG Sheet downloaded!", "success");
    return;
  }

  const { pw, ph, orient } = getBigSheetDims();
  const dpi = Number($("sh-dpi")?.value || 300);
  const dpiScale = dpi / 25.4;
  const wPx = Math.round(pw * dpiScale);
  const hPx = Math.round(ph * dpiScale);
  if (wPx * hPx > 160000000 || Math.max(wPx, hPx) > 32767) {
    showToast("This image exceeds the raster limit. Use vector SVG or a lower DPI.", "error");
    return;
  }
  showToast(`Rendering ${dpi} DPI ${fmt.toUpperCase()}...`, "success");
  const dataUrl = await svgToRasterDataUrl(activeBigSheetSvg, wPx, hPx, fmt === "jpg" ? "jpg" : "png");

  if (fmt === "pdf") {
    if (!window.jspdf?.jsPDF) { showToast("PDF library loading.", "error"); return; }
    const doc = new window.jspdf.jsPDF({ orientation: orient === "L" ? "l" : "p", unit: "mm", format: [pw, ph] });
    doc.addImage(dataUrl, "PNG", 0, 0, pw, ph);
    doc.save(`NCRVS_Sheet_${sheetIndex + 1}_${dpi}DPI_${getISTParts(new Date()).date}.pdf`);
    showToast("Big Sheet PDF downloaded!", "success");
    return;
  }

  const a = document.createElement("a");
  const url = URL.createObjectURL(sheetRasterBlob(dataUrl, dpi, fmt));
  a.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  a.download = `NCRVS_Sheet_${sheetIndex + 1}_${dpi}DPI_${getISTParts(new Date()).date}.${fmt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast(`Big Sheet ${dpi} DPI ${fmt.toUpperCase()} downloaded!`, "success");
}

function printBigSheet() {
  if (!activeBigSheetSvg) return;
  const { pw, ph } = getBigSheetDims();
  const printArea = $("print-area");
  printArea.className = "";
  printArea.innerHTML = allSheets.map(svg => `<div class="print-label" style="width:${pw}mm;height:${ph}mm;">${svg}</div>`).join("");
  let styleEl = $("stk-dynamic-page-style");
  if (!styleEl) { styleEl = document.createElement("style"); styleEl.id = "stk-dynamic-page-style"; document.head.appendChild(styleEl); }
  styleEl.textContent = `@page { size: ${pw}mm ${ph}mm; margin: 0; }`;
  setTimeout(() => window.print(), 100);
}

// ==================== DEPOT GATE POSTERS ====================
function renderGatePosterPreview() {
  const host = $("poster-preview-host");
  if (!host) return;
  const title = $("pos-title")?.value || "NORTH CENTRAL RAILWAY • COACHING DEPOT KANPUR";
  const sub = $("pos-sub")?.value || "MANDATORY VEHICLE QR PASS & SAFETY CHECKPOINT";
  const gate = $("pos-gate")?.value || "MAIN ENTRY GATE";
  const rules = ($("pos-rules")?.value || "").split("\n").filter((l) => l.trim());
  const portalUrl = `${window.location.origin}/?mode=signup`;

  host.innerHTML = `<div id="gate-poster-card" class="gate-poster-card">
    <div class="gp-top">${esc(title)}</div>
    <div class="gp-banner">${esc(sub)}</div>
    <div class="gp-gate">${esc(gate)}</div>
    <div class="gp-qr-box"><div id="gp-qr-slot"></div><span class="mono">${esc(portalUrl)}</span></div>
    <div class="gp-rules">${rules.map((r) => `<div>${esc(r)}</div>`).join("")}</div>
    <div class="gp-foot">NCRVS SMART GATE CONTROL &bull; COACHING DEPOT KANPUR</div>
  </div>`;

  if (window.QRCode && $("gp-qr-slot")) {
    new window.QRCode($("gp-qr-slot"), {
      text: portalUrl,
      width: 170,
      height: 170,
      colorDark: "#0f172a",
      colorLight: "#ffffff",
      correctLevel: window.QRCode.CorrectLevel.H
    });
  }
}

async function downloadGatePosterPng() {
  const el = $("gate-poster-card");
  if (!el || !window.html2canvas) return;
  const canvas = await window.html2canvas(el, { scale: 2.5, backgroundColor: "#ffffff", useCORS: true });
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `NCRVS_Gate_Poster_${getISTParts(new Date()).date}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast("Gate Poster PNG downloaded!", "success");
}

async function printGatePoster() {
  const el = $("gate-poster-card");
  if (!el || !window.html2canvas) return;
  const canvas = await window.html2canvas(el, { scale: 2.5, backgroundColor: "#ffffff", useCORS: true });
  const printArea = $("print-area");
  printArea.className = "";
  printArea.innerHTML = `<div class="print-label" style="width:210mm;height:297mm;"><img src="${canvas.toDataURL("image/png")}" style="width:210mm;height:297mm;object-fit:contain;" /></div>`;
  let styleEl = $("stk-dynamic-page-style");
  if (!styleEl) { styleEl = document.createElement("style"); styleEl.id = "stk-dynamic-page-style"; document.head.appendChild(styleEl); }
  styleEl.textContent = `@page { size: A4 portrait; margin: 0; }`;
  setTimeout(() => window.print(), 180);
}

let activePermRole = "SUPERVISOR";

function renderPermRoles() {
  const host = $("perm-roles-list");
  if (!host) return;
  const roles = state.roles.filter((r) => r.role_key !== "SUPER_ADMIN");
  if (roles.length && !roles.some((r) => r.role_key === activePermRole)) {
    activePermRole = roles[0].role_key;
  }
  host.innerHTML = roles
    .map((r) => {
      const active = r.role_key === activePermRole ? "active" : "";
      return `<div class="b-role-card ${active}" onclick="selectPermRole('${esc(r.role_key)}')">
        <div>
          <strong>${esc(r.role_name)}</strong>
          <span>${esc(r.role_key)}</span>
        </div>
      </div>`;
    })
    .join("");
}

function selectPermRole(roleKey) {
  activePermRole = roleKey;
  renderPermRoles();
  renderRolePermsGrid();
}

function renderRolePermsGrid() {
  const grid = $("perm-role-grid");
  if (!grid) return;
  const roleObj = state.roles.find((r) => r.role_key === activePermRole);
  if ($("perm-role-title")) {
    $("perm-role-title").textContent = roleObj ? `${roleObj.role_name} — Default Permissions` : "Role Permissions";
  }
  let perms = {};
  if (roleObj) {
    try { perms = JSON.parse(roleObj.default_permissions_json || "{}"); } catch { perms = {}; }
  }
  grid.innerHTML = PERMISSION_CATALOG.map((p) => {
    const checked = perms[p.key] ? "checked" : "";
    return `<label class="perm-item">
      <div>
        <strong>${esc(p.label)}</strong>
        <span>${esc(p.desc)}</span>
      </div>
      <input type="checkbox" class="perm-switch" data-perm-key="${esc(p.key)}" ${checked} />
    </label>`;
  }).join("");
}

async function saveRolePermissions() {
  const perms = {};
  document.querySelectorAll("#perm-role-grid input[data-perm-key]").forEach((cb) => {
    perms[cb.dataset.permKey] = cb.checked;
  });
  try {
    await apiFetch(`/api/admin/roles/${encodeURIComponent(activePermRole)}`, {
      method: "PUT",
      body: JSON.stringify({ default_permissions: perms })
    });
    showToast("Role default permissions saved!", "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function openUserPermsModal(userId) {
  const u = state.users.find((x) => x.id === userId);
  if (!u) return;
  const roleObj = state.roles.find((r) => r.role_key === u.role);
  $("uperm-user-id").value = u.id;
  $("uperm-user-lbl").textContent = `${u.full_name} (@${u.username}) — ${roleObj ? roleObj.role_name : u.role}`;

  let perms = {};
  try { perms = JSON.parse(u.permissions_json || "{}"); } catch { perms = {}; }

  $("uperm-grid").innerHTML = PERMISSION_CATALOG.map((p) => {
    const checked = perms[p.key] || perms.all ? "checked" : "";
    return `<label class="perm-item">
      <div>
        <strong>${esc(p.label)}</strong>
        <span>${esc(p.desc)}</span>
      </div>
      <input type="checkbox" class="perm-switch" data-uperm-key="${esc(p.key)}" ${checked} />
    </label>`;
  }).join("");

  $("user-perms-modal").classList.remove("hidden");
}

function closeUserPermsModal() {
  $("user-perms-modal").classList.add("hidden");
}

async function handleSaveUserPerms(e) {
  e.preventDefault();
  const userId = $("uperm-user-id").value;
  const perms = {};
  document.querySelectorAll("#uperm-grid input[data-uperm-key]").forEach((cb) => {
    perms[cb.dataset.upermKey] = cb.checked;
  });
  try {
    await apiFetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ permissions: perms })
    });
    closeUserPermsModal();
    showToast("User permissions updated!", "success");
    await loadAdminWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function applyTheme(theme) {
  const t = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "light" ? "#eaf0f6" : "#060b16");
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "dark";
  const next = cur === "light" ? "dark" : "light";
  localStorage.setItem("ncrvs_theme", next);
  applyTheme(next);
}

applyTheme(localStorage.getItem("ncrvs_theme") || "dark");

  Object.assign(window, {
  setAuthMode,
  togglePassword,
  toggleStatusDrawer,
  handleSignIn,
  handleSignUp,
  handleCheckStatus,
  handleLogout,
  switchDashTab,
  switchControlPanelTab,
  toggleSidebar,
  toggleMobileSidebar,
  openBuilderForCurrentRole,
  openRoleFieldsFromGrid,
  selectRegRole,
  renderDynamicRegForm,
  handleAadhaarLive,
  handleCreateUser,
  renderUsersList,
  toggleUserActive,
  deleteUser,
  selectBuilderRole,
  moveField,
  quickToggleField,
  deleteField,
  openRoleModal,
  closeRoleModal,
  handleSaveRole,
  deleteRole,
  toggleOptionsInput,
  openFieldModal,
  closeFieldModal,
  handleSaveField,
  openCameraModal,
  openPhotoLightbox,
  closePhotoLightbox,
  closeCameraModal,
  toggleCameraFlash,
  switchCameraFacing,
  captureCameraPhoto,
  handlePhotoFileSelect,
  clearPhotoField,
  openPromoteModal,
  closePromoteModal,
  handlePromoteUser,
  openVehicleModal,
  closeVehicleModal,
  handleAddExtraVehicle,
  deleteExtraVehicle,
  toggleShowPass,
  openEditUserModal,
  closeEditUserModal,
  deleteUserFromModal,
  handleSaveEditUser,
  selectPermRole,
  saveRolePermissions,
  openUserPermsModal,
  closeUserPermsModal,
  handleSaveUserPerms,
  setUsersRoleFilter,
  setUsersViewMode,
  addConditionRuleRow,
  openSelfRegFieldBuilder,
  handleSaveSelfRegSettings,
  openFirmModal,
  closeFirmModal,
  handleSaveFirm,
  deleteFirm,
  setApprovalsFilter,
  loadApprovals,
  reviewApproval,
  handleForceChangePassword,
  switchReportTab,
  openIndividualDossier,
  loadCurrentReport,
  renderCurrentReport,
  clearReportFilters,
  exportStyledExcel,
  exportAllReportsWorkbook,
  toggleAllExportFields,
  openQrPassModal,
  closeQrPassModal,
  downloadQrPassPng,
  loadGateDashboard,
  toggleGateQrScanner,
  toggleGateTorch,
  scanGateQrFromFile,
  handleManualGateLookup,
  submitGateScan,
  quickGateExit,
  loadStickersStudio,
  switchStickerStudioMode,
  setStickerColorMode,
  toggleCatColorEditor,
  updateCatColor,
  updateCatColorText,
  toggleMarginMode,
  onSheetSizeChange,
  saveStickerPolicy,
  applyStickerSizePreset,
  onStickerDimInput,
  onSlipModeChange,
  toggleStyleCustomizer,
  toggleStkAccordion,
  updateDigitalPassCountBadge,
  closePublicPassView,
  applyStickerStylePreset,
  selectStyleTarget,
  patchActiveStyle,
  stepActiveFontSize,
  toggleActiveStyleBool,
  resetActiveStyleElement,
  patchQrStyle,
  stepQrSize,
  renderStickerVehiclePicker,
  toggleStickerVehicle,
  selectAllStickers,
  selectStickersByCategory,
  updateStickerPreview,
  downloadSingleSticker,
  printStickers,
  downloadBulkZip,
  renderBigSheetPreview,
  downloadSheetExport,
  printBigSheet,
  renderGatePosterPreview,
  downloadGatePosterPng,
  printGatePoster,
  updateExportPreview,
  handleSaveExportSettings,
  resolveInAppDialog,
  submitInAppDialog,
  toggleTheme
});

let scrollSaveTimer = null;
window.addEventListener("scroll", () => {
  clearTimeout(scrollSaveTimer);
  scrollSaveTimer = setTimeout(() => {
    if (!$("app-view")?.classList.contains("hidden")) {
      sessionStorage.setItem("ncrvs_scroll_y", String(Math.round(window.scrollY)));
    }
  }, 150);
}, { passive: true });

document.addEventListener("DOMContentLoaded", init);
