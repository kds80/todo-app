/*
  app.js
  Behavior for the shared household todo page.

  This file is plain JavaScript. The browser runs it because
  index.html ends with <script src="app.js"></script>.
  There is no build step and no framework.

  Signed-in members of a household share one list in Supabase.
  A todo on the page is a plain object:
    {
      id: "…",
      text: "Buy milk",
      completed: false,
      dueDate: "2026-11-21",   // or null when there is no due date
      category: "Shopping",
      categoryManual: false    // true after someone picks a category
    }

  dueDate uses the same text an <input type="date"> gives us: "YYYY-MM-DD".
*/

// Public project URL and publishable key. The publishable key is meant
// for browser code. Row Level Security still decides who can read or write.
const SUPABASE_URL = "https://uglyzccdwnuyvsqeiith.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_d2GbZfLm0VCPEdy42LBxsA_6P0Pk8qN";

// Old local-only lists were saved under this name.
const STORAGE_KEY = "todos-v1";

// Used when no keyword matches. Also the choice shown for a todo
// whose saved category is missing or not in the list below.
const FALLBACK_CATEGORY = "Other";

/*
  Keyword rules for automatic categories.

  This is the one place to edit when a category needs a new word.
  Add the word to that category's keywords list. Matching is
  case-insensitive and looks at whole words only, so "work" does
  not match "homework".

  A simple plural is accepted too: "email" also matches "emails",
  and "tax" also matches "taxes". List irregular forms yourself
  ("child" will not become "children" on its own).

  If two categories both match, the one with more matching keywords
  wins. A remaining tie goes to the longer keyword, so "buy medicine"
  lands in Health ("medicine") rather than Shopping ("buy").

  These rules run immediately when a todo is added. Gemini then
  looks at the same text in the background and may replace the guess,
  unless someone already picked a category by hand.
*/
const CATEGORY_RULES = [
  {
    name: "Work",
    keywords: [
      "work",
      "office",
      "meeting",
      "email",
      "project",
      "deadline",
      "client",
      "boss",
      "report",
      "presentation",
      "standup",
      "interview",
      "coworker",
      "colleague",
      "manager",
      "resume",
      "slides",
      "sprint",
    ],
  },
  {
    name: "Personal",
    keywords: [
      "personal",
      "birthday",
      "friend",
      "family",
      "hobby",
      "vacation",
      "gift",
      "party",
      "movie",
      "wedding",
      "anniversary",
      "haircut",
    ],
  },
  {
    name: "Shopping",
    keywords: [
      "buy",
      "shop",
      "shopping",
      "grocery",
      "groceries",
      "milk",
      "bread",
      "store",
      "mall",
      "amazon",
      "order",
      "cart",
      "purchase",
      "supermarket",
      "costco",
    ],
  },
  {
    name: "Health",
    keywords: [
      "health",
      "doctor",
      "dentist",
      "gym",
      "workout",
      "work out",
      "medicine",
      "pharmacy",
      "prescription",
      "hospital",
      "clinic",
      "yoga",
      "exercise",
      "vitamin",
      "therapy",
      "checkup",
      "appointment",
    ],
  },
  {
    name: "Home",
    keywords: [
      "home",
      "clean",
      "cleaning",
      "laundry",
      "dishes",
      "vacuum",
      "repair",
      "plumber",
      "kitchen",
      "bathroom",
      "garden",
      "mow",
      "trash",
      "recycle",
      "furniture",
      "paint",
    ],
  },
  {
    name: "Finance",
    keywords: [
      "pay",
      "bill",
      "bank",
      "tax",
      "budget",
      "rent",
      "invoice",
      "salary",
      "money",
      "credit",
      "loan",
      "insurance",
      "invest",
      "savings",
      "expense",
    ],
  },
  {
    name: "Errands",
    keywords: [
      "errand",
      "pickup",
      "pick up",
      "drop off",
      "dropoff",
      "post office",
      "mail",
      "package",
      "return",
      "dry cleaning",
      "gas",
      "fuel",
      "dmv",
    ],
  },
];

// Where Supabase should send people after email confirmation, magic link,
// or password reset. origin + pathname keeps preview URLs working too.
const appUrl = window.location.origin + window.location.pathname;

// Filled in startApp, after the CDN script has loaded.
let supabaseClient = null;

// The list we draw on the page. Filled from Supabase after sign-in.
let todos = [];

// Which filter button is selected: "all", "active", or "completed".
let currentFilter = "all";

// Which category is selected in the dropdown: "all", or a category name.
let currentCategory = "all";

// "signin" or "signup" on the account screen.
let authMode = "signin";

let currentSession = null;
let householdId = null;
let householdName = "";
let householdRole = "";
let realtimeChannel = null;
let reloadTimer = null;
let recoveryMode = false;
let importDismissed = false;

// While a date is being typed, several changes arrive close together
// (month, then day, then year). This timer waits so we paint the finished date.
let dueDatePaintTimer = null;
// Saving the date to the server also waits, so we do not send every keystroke.
let dueDateSaveTimer = null;

const statusBanner = document.querySelector("#status-banner");
const authScreen = document.querySelector("#auth-screen");
const recoveryScreen = document.querySelector("#recovery-screen");
const householdScreen = document.querySelector("#household-screen");
const appScreen = document.querySelector("#app-screen");
const pageLede = document.querySelector("#page-lede");

const authHeading = document.querySelector("#auth-heading");
const authCopy = document.querySelector("#auth-copy");
const authForm = document.querySelector("#auth-form");
const authEmail = document.querySelector("#auth-email");
const authPassword = document.querySelector("#auth-password");
const authSubmit = document.querySelector("#auth-submit");
const authTabs = document.querySelectorAll("[data-auth-mode]");
const magicLinkButton = document.querySelector("#magic-link-button");
const resetPasswordButton = document.querySelector("#reset-password-button");
const recoveryForm = document.querySelector("#recovery-form");
const recoveryPassword = document.querySelector("#recovery-password");

const householdEmail = document.querySelector("#household-email");
const householdSignOut = document.querySelector("#household-sign-out");
const createHouseholdForm = document.querySelector("#create-household-form");
const householdNameInput = document.querySelector("#household-name");
const joinHouseholdForm = document.querySelector("#join-household-form");
const inviteCodeInput = document.querySelector("#invite-code-input");

const sessionEmail = document.querySelector("#session-email");
const householdLabel = document.querySelector("#household-label");
const invitePartnerButton = document.querySelector("#invite-partner-button");
const signOutButton = document.querySelector("#sign-out-button");
const invitePanel = document.querySelector("#invite-panel");
const inviteCodeDisplay = document.querySelector("#invite-code-display");
const inviteExpiry = document.querySelector("#invite-expiry");
const copyInviteButton = document.querySelector("#copy-invite-button");
const newInviteButton = document.querySelector("#new-invite-button");
const revokeInviteButton = document.querySelector("#revoke-invite-button");
const closeInviteButton = document.querySelector("#close-invite-button");
const importBanner = document.querySelector("#import-banner");
const importCopy = document.querySelector("#import-copy");
const importButton = document.querySelector("#import-button");
const skipImportButton = document.querySelector("#skip-import-button");

const form = document.querySelector("#todo-form");
const input = document.querySelector("#todo-input");
const dueDateInput = document.querySelector("#due-date-input");
const list = document.querySelector("#todo-list");
const emptyState = document.querySelector("#empty-state");
const footer = document.querySelector("#todo-footer");
const remainingCount = document.querySelector("#remaining-count");
const clearCompletedButton = document.querySelector("#clear-completed");
const filterButtons = document.querySelectorAll("[data-filter]");
const categoryFilter = document.querySelector("#category-filter");

authForm.addEventListener("submit", onAuthSubmit);
authTabs.forEach(function (button) {
  button.addEventListener("click", onAuthTabClick);
});
magicLinkButton.addEventListener("click", onMagicLink);
resetPasswordButton.addEventListener("click", onResetPassword);
recoveryForm.addEventListener("submit", onSaveNewPassword);
householdSignOut.addEventListener("click", onSignOut);
createHouseholdForm.addEventListener("submit", onCreateHousehold);
joinHouseholdForm.addEventListener("submit", onJoinHousehold);
signOutButton.addEventListener("click", onSignOut);
invitePartnerButton.addEventListener("click", onInvitePartner);
copyInviteButton.addEventListener("click", onCopyInvite);
newInviteButton.addEventListener("click", onInvitePartner);
revokeInviteButton.addEventListener("click", onRevokeInvites);
closeInviteButton.addEventListener("click", function () {
  invitePanel.classList.add("is-hidden");
});
importButton.addEventListener("click", onImportLocalTodos);
skipImportButton.addEventListener("click", onSkipImport);

form.addEventListener("submit", onAddTodo);
list.addEventListener("change", onToggleTodo);
list.addEventListener("change", onDueDateChange);
list.addEventListener("change", onCategoryChange);
list.addEventListener("focusout", onDueDateBlur);
list.addEventListener("click", onDeleteTodo);
list.addEventListener("click", onClearDueDate);
clearCompletedButton.addEventListener("click", onClearCompleted);
filterButtons.forEach(function (button) {
  button.addEventListener("click", onFilterClick);
});
categoryFilter.addEventListener("change", onCategoryFilterChange);

fillCategoryFilter();
startApp();

async function startApp() {
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    showStatus("Could not load the sign-in library. Refresh the page.", true);
    showScreen("auth");
    return;
  }

  supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
  );

  // Recovery links include type=recovery in the URL hash.
  if (window.location.hash.indexOf("type=recovery") !== -1) {
    recoveryMode = true;
  }

  // Auth callbacks must not call other Supabase methods directly.
  // setTimeout moves that work to the next turn, which avoids a known deadlock.
  supabaseClient.auth.onAuthStateChange(function (event, session) {
    window.setTimeout(function () {
      onAuthEvent(event, session);
    }, 0);
  });

  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    showStatus(error.message, true);
    showScreen("auth");
    return;
  }

  await applySession(data.session);
}

async function onAuthEvent(event, session) {
  if (event === "PASSWORD_RECOVERY") {
    recoveryMode = true;
    currentSession = session;
    showScreen("recovery");
    return;
  }

  if (event === "SIGNED_OUT") {
    recoveryMode = false;
    await applySession(null);
    return;
  }

  if (event === "TOKEN_REFRESHED") {
    currentSession = session;
    return;
  }

  await applySession(session);
}

async function applySession(session) {
  currentSession = session;

  if (recoveryMode) {
    showScreen("recovery");
    return;
  }

  if (!session || !session.user) {
    await leaveHousehold();
    showScreen("auth");
    pageLede.textContent = "A shared list for the two of you.";
    return;
  }

  await loadHousehold();
}

async function loadHousehold() {
  const user = currentSession.user;
  const { data, error } = await supabaseClient
    .from("household_members")
    .select("household_id, role, households(id, name)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    showStatus(error.message, true);
    showScreen("household");
    householdEmail.textContent = user.email || "";
    return;
  }

  if (!data) {
    await leaveHousehold();
    householdEmail.textContent = user.email || "";
    showScreen("household");
    pageLede.textContent = "Create a household, or join with a code.";
    return;
  }

  householdId = data.household_id;
  householdRole = data.role;
  householdName =
    data.households && data.households.name ? data.households.name : "Household";

  sessionEmail.textContent = user.email || "";
  householdLabel.textContent = householdName;
  invitePartnerButton.classList.toggle("is-hidden", householdRole !== "owner");
  pageLede.textContent = "Shared with everyone in this household.";
  showScreen("app");
  maybeShowImportBanner();
  await reloadTodos();
  subscribeToTodos();
}

async function leaveHousehold() {
  todos = [];
  householdId = null;
  householdName = "";
  householdRole = "";
  invitePanel.classList.add("is-hidden");
  importBanner.classList.add("is-hidden");
  await unsubscribeFromTodos();
}

function showScreen(name) {
  authScreen.classList.toggle("is-hidden", name !== "auth");
  recoveryScreen.classList.toggle("is-hidden", name !== "recovery");
  householdScreen.classList.toggle("is-hidden", name !== "household");
  appScreen.classList.toggle("is-hidden", name !== "app");
}

function showStatus(message, isError) {
  if (!message) {
    statusBanner.textContent = "";
    statusBanner.classList.add("is-hidden");
    statusBanner.classList.remove("is-error");
    return;
  }
  statusBanner.textContent = message;
  statusBanner.classList.remove("is-hidden");
  statusBanner.classList.toggle("is-error", isError === true);
}

function onAuthTabClick(event) {
  authMode = event.currentTarget.dataset.authMode;
  authTabs.forEach(function (button) {
    const selected = button.dataset.authMode === authMode;
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  authSubmit.textContent = authMode === "signup" ? "Create account" : "Sign in";
  authHeading.textContent = authMode === "signup" ? "Create account" : "Sign in";
  authCopy.textContent =
    authMode === "signup"
      ? "Create an account with email and password. You will need to confirm the email."
      : "Use the email and password for this household list.";
  authPassword.autocomplete =
    authMode === "signup" ? "new-password" : "current-password";
  showStatus("");
}

async function onAuthSubmit(event) {
  event.preventDefault();
  showStatus("");

  const email = authEmail.value.trim();
  const password = authPassword.value;
  if (email === "" || password === "") {
    return;
  }

  if (authMode === "signup") {
    const { data, error } = await supabaseClient.auth.signUp({
      email: email,
      password: password,
      options: { emailRedirectTo: appUrl },
    });
    if (error) {
      showStatus(error.message, true);
      return;
    }
    // Confirming email is required. A null session means the account exists
    // but the person still has to open the email.
    if (!data.session) {
      showStatus("Check your email to confirm the account, then sign in.");
      return;
    }
    return;
  }

  const { error } = await supabaseClient.auth.signInWithPassword({
    email: email,
    password: password,
  });
  if (error) {
    showStatus(error.message, true);
  }
}

async function onMagicLink() {
  const email = authEmail.value.trim();
  if (email === "") {
    showStatus("Enter your email first.", true);
    authEmail.focus();
    return;
  }

  const { error } = await supabaseClient.auth.signInWithOtp({
    email: email,
    options: { emailRedirectTo: appUrl, shouldCreateUser: true },
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }
  showStatus("Check your email for a sign-in link.");
}

async function onResetPassword() {
  const email = authEmail.value.trim();
  if (email === "") {
    showStatus("Enter your email first.", true);
    authEmail.focus();
    return;
  }

  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: appUrl,
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }
  showStatus("Check your email for a password reset link.");
}

async function onSaveNewPassword(event) {
  event.preventDefault();
  const password = recoveryPassword.value;
  if (password === "") {
    return;
  }

  const { error } = await supabaseClient.auth.updateUser({ password: password });
  if (error) {
    showStatus(error.message, true);
    return;
  }

  recoveryMode = false;
  recoveryPassword.value = "";
  showStatus("Password saved.");
  const { data, error: sessionError } = await supabaseClient.auth.getSession();
  if (sessionError) {
    showStatus(sessionError.message, true);
    return;
  }
  await applySession(data.session);
}

async function onSignOut() {
  showStatus("");
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showStatus(error.message, true);
  }
}

async function onCreateHousehold(event) {
  event.preventDefault();
  const name = householdNameInput.value.trim();
  if (name === "") {
    return;
  }

  const { data, error } = await supabaseClient.rpc("create_household", {
    p_name: name,
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }
  if (!data) {
    showStatus("Could not create the household.", true);
    return;
  }

  showStatus("");
  await loadHousehold();
}

async function onJoinHousehold(event) {
  event.preventDefault();
  const code = inviteCodeInput.value.trim();
  if (code === "") {
    return;
  }

  const { data, error } = await supabaseClient.rpc("join_household", {
    p_invite_code: code,
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }
  if (!data) {
    showStatus("Could not join that household.", true);
    return;
  }

  inviteCodeInput.value = "";
  showStatus("");
  await loadHousehold();
}

async function onInvitePartner() {
  if (!householdId || householdRole !== "owner") {
    return;
  }

  const { data, error } = await supabaseClient.rpc("create_household_invite", {
    p_household_id: householdId,
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }

  const invite = Array.isArray(data) ? data[0] : data;
  if (!invite || !invite.invite_code) {
    showStatus("Could not create an invite code.", true);
    return;
  }

  inviteCodeDisplay.textContent = invite.invite_code;
  inviteExpiry.textContent = invite.expires_at
    ? "Expires " + new Date(invite.expires_at).toLocaleString()
    : "";
  invitePanel.classList.remove("is-hidden");
  showStatus("Copy the code now. It cannot be shown again later.");
}

async function onCopyInvite() {
  const code = inviteCodeDisplay.textContent;
  if (!code) {
    return;
  }

  try {
    await navigator.clipboard.writeText(code);
    showStatus("Invite code copied.");
  } catch (error) {
    showStatus("Could not copy automatically. Select the code and copy it.", true);
  }
}

async function onRevokeInvites() {
  if (!householdId || householdRole !== "owner") {
    return;
  }

  const { error } = await supabaseClient.rpc("revoke_household_invites", {
    p_household_id: householdId,
  });
  if (error) {
    showStatus(error.message, true);
    return;
  }

  inviteCodeDisplay.textContent = "";
  inviteExpiry.textContent = "";
  invitePanel.classList.add("is-hidden");
  showStatus("Open invites were revoked.");
}

function readLocalTodos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isValidLocalTodo).map(withSavedFields);
  } catch (error) {
    console.warn("Could not read the old local list.", error);
    return [];
  }
}

function maybeShowImportBanner() {
  if (importDismissed) {
    importBanner.classList.add("is-hidden");
    return;
  }
  const localTodos = readLocalTodos();
  if (localTodos.length === 0) {
    importBanner.classList.add("is-hidden");
    return;
  }
  importCopy.textContent =
    localTodos.length === 1
      ? "This browser has 1 todo from the old local list."
      : "This browser has " + localTodos.length + " todos from the old local list.";
  importBanner.classList.remove("is-hidden");
}

function onSkipImport() {
  importDismissed = true;
  importBanner.classList.add("is-hidden");
}

async function onImportLocalTodos() {
  const localTodos = readLocalTodos();
  if (!householdId || localTodos.length === 0) {
    importBanner.classList.add("is-hidden");
    return;
  }

  const rows = localTodos.map(function (item) {
    return {
      household_id: householdId,
      text: item.text,
      completed: item.completed,
      due_date: item.dueDate,
      category: item.category,
      category_manual: item.categoryManual === true,
    };
  });

  const { error } = await supabaseClient.from("todos").insert(rows);
  if (error) {
    showStatus(error.message, true);
    return;
  }

  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.warn("Imported the list, but could not clear the old local copy.", error);
  }

  importBanner.classList.add("is-hidden");
  showStatus("Imported the old local list into this household.");
  await reloadTodos();
}

function subscribeToTodos() {
  unsubscribeFromTodos();
  if (!householdId) {
    return;
  }

  // Stay unfiltered. Delete events only carry the row id, so a household
  // filter would miss them. Reloading the list is enough for two people.
  realtimeChannel = supabaseClient
    .channel("todos-" + householdId)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "todos" },
      function () {
        reloadTodosDebounced();
      }
    )
    .subscribe(function (status) {
      if (status === "SUBSCRIBED") {
        reloadTodos();
      }
    });
}

async function unsubscribeFromTodos() {
  if (!realtimeChannel) {
    return;
  }
  const channel = realtimeChannel;
  realtimeChannel = null;
  const { error } = await supabaseClient.removeChannel(channel);
  if (error) {
    console.warn("Could not close the live todo channel.", error);
  }
}

function reloadTodosDebounced() {
  window.clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(function () {
    reloadTimer = null;
    reloadTodos();
  }, 200);
}

async function reloadTodos() {
  if (!householdId) {
    return;
  }

  // Rebuilding the list while a date is being typed would drop keystrokes.
  if (isEditingDueDate()) {
    reloadTodosDebounced();
    return;
  }

  const { data, error } = await supabaseClient
    .from("todos")
    .select("*")
    .eq("household_id", householdId)
    .order("created_at");

  if (error) {
    showStatus(error.message, true);
    return;
  }

  todos = (data || []).map(fromRow);
  render();
}

function fromRow(row) {
  return {
    id: row.id,
    text: row.text,
    completed: row.completed === true,
    dueDate: normalizeDueDate(row.due_date),
    category: normalizeCategory(row.category) || FALLBACK_CATEGORY,
    categoryManual: row.category_manual === true,
  };
}

async function onAddTodo(event) {
  event.preventDefault();

  const text = input.value.trim();
  if (text === "" || !householdId) {
    return;
  }

  const dueDate = normalizeDueDate(dueDateInput.value);
  const category = categorize(text);

  const { data, error } = await supabaseClient
    .from("todos")
    .insert({
      household_id: householdId,
      text: text,
      completed: false,
      due_date: dueDate,
      category: category,
      category_manual: false,
    })
    .select()
    .single();

  if (error) {
    showStatus(error.message, true);
    return;
  }

  input.value = "";
  dueDateInput.value = "";
  showStatus("");

  if (data) {
    todos.push(fromRow(data));
    render();
    refineCategoryInBackground(data.id, text);
  } else {
    await reloadTodos();
  }
}

// Ask the server to run Gemini. If that fails, keep the keyword category.
async function refineCategoryInBackground(todoId, text) {
  if (!currentSession || !currentSession.access_token) {
    return;
  }

  try {
    const response = await fetch("/api/categorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + currentSession.access_token,
      },
      body: JSON.stringify({ text: text }),
    });
    if (!response.ok) {
      return;
    }

    const payload = await response.json();
    const next = normalizeCategory(payload && payload.category);
    if (!next) {
      return;
    }

    const todo = findTodo(todoId);
    // A manual choice always wins, including one made while Gemini was thinking.
    if (!todo || todo.categoryManual || todo.category === next) {
      return;
    }

    await updateTodo(todoId, { category: next, category_manual: false });
  } catch (error) {
    // Opening the files without the Vercel function, or a network blip,
    // should not undo the keyword guess.
  }
}

async function onToggleTodo(event) {
  const checkbox = event.target.closest("[data-action='toggle']");
  if (!checkbox) {
    return;
  }

  const id = checkbox.closest("[data-id]").dataset.id;
  const todo = findTodo(id);
  if (!todo) {
    return;
  }

  const completed = checkbox.checked;
  todo.completed = completed;
  render();
  await updateTodo(id, { completed: completed });
}

function onDueDateChange(event) {
  const dueInput = event.target.closest("[data-action='set-due']");
  if (!dueInput) {
    return;
  }

  applyDueDate(dueInput);
  scheduleDueDatePaint(dueInput);
}

function onDueDateBlur(event) {
  const dueInput = event.target.closest("[data-action='set-due']");
  if (!dueInput) {
    return;
  }

  applyDueDate(dueInput);
  window.setTimeout(render, 0);
}

function applyDueDate(dueInput) {
  const id = dueInput.closest("[data-id]").dataset.id;
  const todo = findTodo(id);
  if (!todo) {
    return;
  }

  todo.dueDate = normalizeDueDate(dueInput.value);
  scheduleDueDateSave(id, todo.dueDate);
}

function scheduleDueDateSave(id, dueDate) {
  window.clearTimeout(dueDateSaveTimer);
  dueDateSaveTimer = window.setTimeout(function () {
    dueDateSaveTimer = null;
    updateTodo(id, { due_date: dueDate });
  }, 250);
}

function scheduleDueDatePaint(dueInput) {
  window.clearTimeout(dueDatePaintTimer);
  dueDatePaintTimer = window.setTimeout(function () {
    dueDatePaintTimer = null;
    if (!dueInput.isConnected) {
      return;
    }
    paintDueAppearance(dueInput);
  }, 200);
}

function paintDueAppearance(dueInput) {
  const item = dueInput.closest(".todo");
  const todo = findTodo(item.dataset.id);
  if (!todo) {
    return;
  }

  const status = dueStatus(todo);
  item.classList.toggle("is-overdue", status === "overdue");
  item.classList.toggle("is-due-today", status === "today");

  const summary = item.querySelector(".due-line");
  if (!todo.dueDate) {
    if (summary) {
      summary.remove();
    }
  } else if (summary) {
    summary.replaceWith(renderDueSummary(todo, status));
  } else {
    const editor = item.querySelector(".due-editor");
    editor.parentNode.insertBefore(renderDueSummary(todo, status), editor);
  }

  const labelText = item.querySelector(".due-editor-label span");
  if (labelText) {
    labelText.textContent = todo.dueDate ? "Change date" : "Add date";
  }

  let clearButton = item.querySelector("[data-action='clear-due']");
  if (todo.dueDate && !clearButton) {
    clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.className = "clear-date-button";
    clearButton.dataset.action = "clear-due";
    clearButton.textContent = "Clear date";
    clearButton.setAttribute("aria-label", "Clear due date for " + todo.text);
    item.querySelector(".due-editor").appendChild(clearButton);
  }
  if (!todo.dueDate && clearButton) {
    clearButton.remove();
  }
}

async function onCategoryChange(event) {
  const select = event.target.closest("[data-action='set-category']");
  if (!select) {
    return;
  }

  const id = select.closest("[data-id]").dataset.id;
  const todo = findTodo(id);
  if (!todo) {
    return;
  }

  const next = normalizeCategory(select.value);
  if (!next) {
    return;
  }

  todo.category = next;
  todo.categoryManual = true;
  render();
  await updateTodo(id, { category: next, category_manual: true });
}

async function onClearDueDate(event) {
  const button = event.target.closest("[data-action='clear-due']");
  if (!button) {
    return;
  }

  const id = button.closest("[data-id]").dataset.id;
  const todo = findTodo(id);
  if (!todo) {
    return;
  }

  todo.dueDate = null;
  render();
  await updateTodo(id, { due_date: null });
}

async function onDeleteTodo(event) {
  const button = event.target.closest("[data-action='delete']");
  if (!button) {
    return;
  }

  const id = button.closest("[data-id]").dataset.id;
  todos = todos.filter(function (item) {
    return item.id !== id;
  });
  render();

  const { error } = await supabaseClient
    .from("todos")
    .delete()
    .eq("id", id)
    .eq("household_id", householdId);

  if (error) {
    showStatus(error.message, true);
    await reloadTodos();
  }
}

async function onClearCompleted() {
  const completedIds = todos
    .filter(function (item) {
      return item.completed === true;
    })
    .map(function (item) {
      return item.id;
    });

  todos = todos.filter(function (item) {
    return item.completed === false;
  });
  render();

  for (let i = 0; i < completedIds.length; i++) {
    const { error } = await supabaseClient
      .from("todos")
      .delete()
      .eq("id", completedIds[i])
      .eq("household_id", householdId);
    if (error) {
      showStatus(error.message, true);
      await reloadTodos();
      return;
    }
  }
}

async function updateTodo(id, fields) {
  const { data, error } = await supabaseClient
    .from("todos")
    .update(fields)
    .eq("id", id)
    .eq("household_id", householdId)
    .select()
    .single();

  if (error) {
    showStatus(error.message, true);
    await reloadTodos();
    return;
  }

  if (data) {
    const next = fromRow(data);
    todos = todos.map(function (item) {
      return item.id === id ? next : item;
    });
    if (!isEditingDueDate()) {
      render();
    }
  }
}

function isEditingDueDate() {
  const active = document.activeElement;
  return Boolean(active && active.closest && active.closest("[data-action='set-due']"));
}

function isValidLocalTodo(item) {
  return (
    item !== null &&
    typeof item === "object" &&
    typeof item.id === "string" &&
    typeof item.text === "string" &&
    typeof item.completed === "boolean"
  );
}

function withSavedFields(item) {
  const savedCategory = normalizeCategory(item.category);
  const category = savedCategory || categorize(item.text);

  return {
    id: item.id,
    text: item.text,
    completed: item.completed,
    dueDate: normalizeDueDate(item.dueDate),
    category: category,
    categoryManual: item.categoryManual === true && savedCategory !== null,
  };
}

function normalizeCategory(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }
  const names = allCategories();
  for (let i = 0; i < names.length; i++) {
    if (names[i] === value) {
      return value;
    }
  }
  return null;
}

function allCategories() {
  const names = CATEGORY_RULES.map(function (rule) {
    return rule.name;
  });
  names.push(FALLBACK_CATEGORY);
  return names;
}

function categorize(text) {
  let bestName = FALLBACK_CATEGORY;
  let bestScore = 0;
  let bestKeywordLength = 0;

  CATEGORY_RULES.forEach(function (rule) {
    let score = 0;
    let longestMatch = 0;

    rule.keywords.forEach(function (keyword) {
      if (matchesKeyword(text, keyword)) {
        score += 1;
        if (keyword.length > longestMatch) {
          longestMatch = keyword.length;
        }
      }
    });

    const betterScore = score > bestScore;
    const longerTie = score === bestScore && score > 0 && longestMatch > bestKeywordLength;
    if (betterScore || longerTie) {
      bestName = rule.name;
      bestScore = score;
      bestKeywordLength = longestMatch;
    }
  });

  return bestName;
}

function matchesKeyword(text, keyword) {
  const escaped = escapeForRegExp(keyword);
  const plural = keyword.indexOf(" ") === -1 && !/s$/i.test(keyword) ? "(?:s|es)?" : "";
  const pattern = new RegExp("\\b" + escaped + plural + "\\b", "i");
  return pattern.test(text);
}

function escapeForRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeDueDate(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }
  if (!parseIsoDate(value)) {
    return null;
  }
  return value;
}

function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function onFilterClick(event) {
  currentFilter = event.currentTarget.dataset.filter;
  render();
}

function onCategoryFilterChange() {
  currentCategory = categoryFilter.value;
  render();
}

function fillCategoryFilter() {
  allCategories().forEach(function (name) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    categoryFilter.appendChild(option);
  });
}

function visibleTodos() {
  return todos.filter(function (item) {
    if (currentFilter === "active" && item.completed) {
      return false;
    }
    if (currentFilter === "completed" && !item.completed) {
      return false;
    }
    if (currentCategory !== "all" && item.category !== currentCategory) {
      return false;
    }
    return true;
  });
}

function render() {
  const remaining = todos.filter(function (item) {
    return item.completed === false;
  }).length;

  const visible = visibleTodos();
  list.innerHTML = "";

  if (currentCategory === "all") {
    appendGroupedTodos(visible);
  } else {
    visible.forEach(function (todo) {
      list.appendChild(renderTodo(todo));
    });
  }

  const isEmpty = visible.length === 0;
  emptyState.textContent = emptyMessage();
  emptyState.classList.toggle("is-hidden", !isEmpty);
  list.classList.toggle("is-hidden", isEmpty);
  footer.classList.toggle("is-hidden", todos.length === 0);

  remainingCount.textContent = remainingLabel(remaining);
  clearCompletedButton.disabled = remaining === todos.length;

  filterButtons.forEach(function (button) {
    const selected = button.dataset.filter === currentFilter;
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
}

function emptyMessage() {
  if (todos.length === 0) {
    return "Nothing here yet. Add a task above.";
  }

  const categoryBit = currentCategory === "all" ? "" : currentCategory.toLowerCase() + " ";
  if (currentFilter === "active") {
    return "No active " + categoryBit + "tasks.";
  }
  if (currentFilter === "completed") {
    return "No completed " + categoryBit + "tasks.";
  }
  if (currentCategory !== "all") {
    return "No " + categoryBit + "tasks.";
  }
  return "Nothing here yet. Add a task above.";
}

function appendGroupedTodos(visible) {
  allCategories().forEach(function (name) {
    const group = visible.filter(function (todo) {
      return todo.category === name;
    });
    if (group.length === 0) {
      return;
    }

    list.appendChild(renderCategoryHeading(name, group.length));
    group.forEach(function (todo) {
      list.appendChild(renderTodo(todo));
    });
  });
}

function renderCategoryHeading(name, count) {
  const heading = document.createElement("li");
  heading.className = "category-heading";
  heading.textContent = count === 1 ? name + " · 1 task" : name + " · " + count + " tasks";
  return heading;
}

function renderTodo(todo) {
  const status = dueStatus(todo);

  const item = document.createElement("li");
  item.className = "todo";
  if (todo.completed) {
    item.classList.add("is-done");
  }
  if (status === "overdue") {
    item.classList.add("is-overdue");
  }
  if (status === "today") {
    item.classList.add("is-due-today");
  }
  item.dataset.id = todo.id;

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = todo.completed;
  checkbox.dataset.action = "toggle";
  checkbox.setAttribute("aria-label", todo.completed ? "Mark as not done" : "Mark as done");

  const body = document.createElement("div");
  body.className = "todo-body";

  const heading = document.createElement("div");
  heading.className = "todo-heading";

  const text = document.createElement("span");
  text.className = "todo-text";
  text.textContent = todo.text;
  heading.appendChild(text);
  heading.appendChild(renderCategoryLabel(todo));
  body.appendChild(heading);

  if (todo.dueDate) {
    body.appendChild(renderDueSummary(todo, status));
  }

  body.appendChild(renderCategoryEditor(todo));
  body.appendChild(renderDueEditor(todo));

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "delete-button";
  removeButton.dataset.action = "delete";
  removeButton.textContent = "Delete";
  removeButton.setAttribute("aria-label", "Delete " + todo.text);

  item.appendChild(checkbox);
  item.appendChild(body);
  item.appendChild(removeButton);
  return item;
}

function renderCategoryLabel(todo) {
  const label = document.createElement("span");
  label.className = "category-label category-" + categoryClass(todo.category);
  label.textContent = todo.category;
  return label;
}

function categoryClass(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
}

function renderCategoryEditor(todo) {
  const editor = document.createElement("div");
  editor.className = "category-editor";

  const label = document.createElement("label");
  label.className = "category-editor-label";

  const labelText = document.createElement("span");
  labelText.textContent = "Category";

  const select = document.createElement("select");
  select.dataset.action = "set-category";
  select.setAttribute("aria-label", "Category for " + todo.text);

  allCategories().forEach(function (name) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    option.selected = name === todo.category;
    select.appendChild(option);
  });

  label.appendChild(labelText);
  label.appendChild(select);
  editor.appendChild(label);
  return editor;
}

function renderDueSummary(todo, status) {
  const line = document.createElement("p");
  line.className = "due-line";

  const dateText = document.createElement("span");
  dateText.className = "due-date";
  dateText.textContent = "Due " + formatDueDate(todo.dueDate);
  line.appendChild(dateText);

  if (status === "overdue" || status === "today") {
    const flag = document.createElement("span");
    flag.className = "due-flag " + (status === "overdue" ? "is-overdue" : "is-today");
    flag.textContent = status === "overdue" ? "Overdue" : "Due today";
    line.appendChild(flag);
  }

  return line;
}

function renderDueEditor(todo) {
  const editor = document.createElement("div");
  editor.className = "due-editor";

  const label = document.createElement("label");
  label.className = "due-editor-label";

  const labelText = document.createElement("span");
  labelText.textContent = todo.dueDate ? "Change date" : "Add date";

  const dueInput = document.createElement("input");
  dueInput.type = "date";
  dueInput.dataset.action = "set-due";
  dueInput.value = todo.dueDate || "";
  dueInput.setAttribute("aria-label", "Due date for " + todo.text);

  label.appendChild(labelText);
  label.appendChild(dueInput);
  editor.appendChild(label);

  if (todo.dueDate) {
    const clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.className = "clear-date-button";
    clearButton.dataset.action = "clear-due";
    clearButton.textContent = "Clear date";
    clearButton.setAttribute("aria-label", "Clear due date for " + todo.text);
    editor.appendChild(clearButton);
  }

  return editor;
}

function dueStatus(todo) {
  if (!todo.dueDate || todo.completed) {
    return "none";
  }

  const due = parseIsoDate(todo.dueDate);
  if (!due) {
    return "none";
  }

  const today = startOfToday().getTime();
  if (due.getTime() < today) {
    return "overdue";
  }
  if (due.getTime() === today) {
    return "today";
  }
  return "upcoming";
}

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatDueDate(isoDate) {
  const date = parseIsoDate(isoDate);
  if (!date) {
    return "";
  }
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function findTodo(id) {
  for (let i = 0; i < todos.length; i++) {
    if (todos[i].id === id) {
      return todos[i];
    }
  }
  return null;
}

function remainingLabel(count) {
  if (count === 1) {
    return "1 item left";
  }
  return count + " items left";
}
