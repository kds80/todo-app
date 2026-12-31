/*
  popup.js
  Behavior for the Chrome toolbar popup.

  This file is plain JavaScript. popup.html loads the vendored
  supabase-js build, then this file. There is no build step.

  The popup talks to the same Supabase project as the website.
  A todo on the list is a plain object:
    {
      id: "…",
      text: "Buy milk",
      completed: false,
      dueDate: "2026-11-21",   // or null when there is no due date
      category: "Shopping",
      categoryManual: false
    }

  dueDate uses the same text an <input type="date"> gives us: "YYYY-MM-DD".
  The popup shows open todos only. Checking one off hides it here;
  the website still lists completed items.
*/

// Public project URL and publishable key. Same values as app.js.
// Row Level Security still decides who can read or write.
const SUPABASE_URL = "https://uglyzccdwnuyvsqeiith.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_d2GbZfLm0VCPEdy42LBxsA_6P0Pk8qN";

// Production site. The popup cannot host sign-up, password reset,
// or household setup, so those stay on the website.
const SITE_URL = "https://todo-app-blush-three-89.vercel.app";
const CATEGORIZE_URL = SITE_URL + "/api/categorize";

const FALLBACK_CATEGORY = "Other";

/*
  Keyword rules for automatic categories.

  Copied from CATEGORY_RULES in app.js so the popup guesses the same
  category the website would. If you add a keyword, update both files.

  Matching is case-insensitive and looks at whole words only, so "work"
  does not match "homework". A simple plural is accepted too.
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

/*
  supabase-js normally saves the session in localStorage.
  An extension popup is a short-lived page, and chrome.storage.local
  is the store that survives closing it. This adapter looks like
  localStorage, but reads and writes through chrome.storage.local.
*/
const chromeStorageAdapter = {
  getItem: function (key) {
    return chrome.storage.local.get(key).then(function (result) {
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        return null;
      }
      return result[key];
    });
  },
  setItem: function (key, value) {
    const payload = {};
    payload[key] = value;
    return chrome.storage.local.set(payload);
  },
  removeItem: function (key) {
    return chrome.storage.local.remove(key);
  },
};

let supabaseClient = null;
let todos = [];
let currentSession = null;
let householdId = null;
let householdName = "";

const statusBanner = document.querySelector("#status-banner");
const authScreen = document.querySelector("#auth-screen");
const householdScreen = document.querySelector("#household-screen");
const appScreen = document.querySelector("#app-screen");

const authForm = document.querySelector("#auth-form");
const authEmail = document.querySelector("#auth-email");
const authPassword = document.querySelector("#auth-password");
const householdEmail = document.querySelector("#household-email");
const householdSignOut = document.querySelector("#household-sign-out");
const sessionEmail = document.querySelector("#session-email");
const householdLabel = document.querySelector("#household-label");
const signOutButton = document.querySelector("#sign-out-button");

const form = document.querySelector("#todo-form");
const input = document.querySelector("#todo-input");
const dueDateInput = document.querySelector("#due-date-input");
const list = document.querySelector("#todo-list");
const emptyState = document.querySelector("#empty-state");
const footer = document.querySelector("#todo-footer");
const remainingCount = document.querySelector("#remaining-count");

authForm.addEventListener("submit", onAuthSubmit);
householdSignOut.addEventListener("click", onSignOut);
signOutButton.addEventListener("click", onSignOut);
form.addEventListener("submit", onAddTodo);
list.addEventListener("change", onToggleTodo);
list.addEventListener("click", onDeleteTodo);

startPopup();

async function startPopup() {
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    showStatus("Could not load the sign-in library. Reload the extension.", true);
    showScreen("auth");
    return;
  }

  supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
    {
      auth: {
        storage: chromeStorageAdapter,
        persistSession: true,
        autoRefreshToken: true,
        // The popup never receives a magic-link or OAuth redirect.
        detectSessionInUrl: false,
      },
    }
  );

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
  if (event === "SIGNED_OUT") {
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

  if (!session || !session.user) {
    leaveHousehold();
    showScreen("auth");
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
    householdEmail.textContent = user.email || "";
    showScreen("household");
    return;
  }

  if (!data) {
    leaveHousehold();
    householdEmail.textContent = user.email || "";
    showScreen("household");
    return;
  }

  householdId = data.household_id;
  householdName =
    data.households && data.households.name ? data.households.name : "Household";

  sessionEmail.textContent = user.email || "";
  householdLabel.textContent = householdName;
  showScreen("app");
  await reloadTodos();
}

function leaveHousehold() {
  todos = [];
  householdId = null;
  householdName = "";
}

function showScreen(name) {
  authScreen.classList.toggle("is-hidden", name !== "auth");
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

async function onAuthSubmit(event) {
  event.preventDefault();
  showStatus("");

  const email = authEmail.value.trim();
  const password = authPassword.value;
  if (email === "" || password === "") {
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

async function onSignOut() {
  showStatus("");
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    showStatus(error.message, true);
  }
}

async function reloadTodos() {
  if (!householdId) {
    return;
  }

  const { data, error } = await supabaseClient
    .from("todos")
    .select("*")
    .eq("household_id", householdId)
    .eq("completed", false)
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
    const response = await fetch(CATEGORIZE_URL, {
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

    // Re-read the row. Someone may have picked a category on the website
    // while Gemini was thinking, and a manual choice always wins.
    const { data, error } = await supabaseClient
      .from("todos")
      .select("id, category, category_manual")
      .eq("id", todoId)
      .eq("household_id", householdId)
      .maybeSingle();

    if (error || !data) {
      return;
    }
    if (data.category_manual === true || data.category === next) {
      return;
    }

    await updateTodo(todoId, { category: next, category_manual: false });
  } catch (error) {
    // A network blip, or CORS before this branch is deployed, should
    // not undo the keyword guess.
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

  // The popup lists open todos only, so completing one removes it here.
  todos = todos.filter(function (item) {
    return item.id !== id;
  });
  render();
  await updateTodo(id, { completed: true });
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
    if (next.completed) {
      todos = todos.filter(function (item) {
        return item.id !== id;
      });
    } else {
      todos = todos.map(function (item) {
        return item.id === id ? next : item;
      });
    }
    render();
  }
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

function render() {
  list.innerHTML = "";

  todos.forEach(function (todo) {
    list.appendChild(renderTodo(todo));
  });

  const isEmpty = todos.length === 0;
  emptyState.classList.toggle("is-hidden", !isEmpty);
  list.classList.toggle("is-hidden", isEmpty);
  footer.classList.toggle("is-hidden", isEmpty);
  remainingCount.textContent = remainingLabel(todos.length);
}

function renderTodo(todo) {
  const status = dueStatus(todo);

  const item = document.createElement("li");
  item.className = "todo";
  if (status === "overdue") {
    item.classList.add("is-overdue");
  }
  if (status === "today") {
    item.classList.add("is-due-today");
  }
  item.dataset.id = todo.id;

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = false;
  checkbox.dataset.action = "toggle";
  checkbox.setAttribute("aria-label", "Mark as done");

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
