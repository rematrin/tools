// creatorhub.js
import {
    getFirestore,
    collection,
    query,
    orderBy,
    onSnapshot,
    addDoc,
    setDoc,
    getDocs,
    deleteDoc,
    doc,
    updateDoc,
    serverTimestamp,
    where,
    getDoc
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// Изначальные данные видео
const initialVideos = [];

let videos = [...initialVideos];
let selectedVideo = null;
let currentFilter = "idea";
let searchQuery = "";
let currentMenuRoute = "videos"; // "videos" | "trash"
let isDeletePermanentMode = false;
let currentViewMode = localStorage.getItem("creatorhub_view_mode") || "list";
let currentGroupMode = localStorage.getItem("creatorhub_group_mode") || "none";

// Переменные каналов
let channels = [];
try {
    const savedChannels = localStorage.getItem("creatorhub_channels");
    if (savedChannels) {
        channels = JSON.parse(savedChannels);
    }
} catch (e) {
    console.error("Error reading saved channels:", e);
}
if (!channels) {
    channels = [];
}
let currentChannelId = localStorage.getItem("creatorhub_current_channel_id");
if (currentChannelId && currentChannelId !== "no_channel") {
    const isVis = channels.some(c => c.id === currentChannelId && !c.hidden);
    if (!isVis) {
        const firstVis = channels.find(c => !c.hidden);
        currentChannelId = firstVis ? firstVis.id : (channels[0] ? channels[0].id : null);
    }
} else if (!currentChannelId) {
    const firstVis = channels.find(c => !c.hidden);
    currentChannelId = firstVis ? firstVis.id : (channels[0] ? channels[0].id : null);
}
let bulkSelectedVideoIds = [];
let isBulkSelectionMode = false;


const SHORTS_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="16" height="16" baseProfile="basic" style="vertical-align: middle; margin-right: 6px; flex-shrink: 0; display: inline-block;"><path fill="#ff3d00" d="M29.103,2.631c4.217-2.198,9.438-0.597,11.658,3.577c2.22,4.173,0.6,9.337-3.617,11.534l-3.468,1.823	c2.987,0.109,5.836,1.75,7.328,4.555c2.22,4.173,0.604,9.337-3.617,11.534L18.897,45.37c-4.217,2.198-9.438,0.597-11.658-3.577	s-0.6-9.337,3.617-11.534l3.468-1.823c-2.987-0.109-5.836-1.75-7.328-4.555c-2.22-4.173-0.6-9.337,3.617-11.534	C10.612,12.346,29.103,2.631,29.103,2.631z M19.122,17.12l11.192,6.91l-11.192,6.877C19.122,30.907,19.122,17.12,19.122,17.12z"/><path fill="#fff" d="M19.122,17.12v13.787l11.192-6.877L19.122,17.12z"/></svg>`;

function formatVideoTitle(title) {
    if (!title) return "";
    if (title.startsWith("* ")) {
        return title.slice(2);
    }
    return title;
}

// --- YOUTUBE API HELPER FUNCTIONS ---
const YOUTUBE_API_KEY = "AIzaSyCeQA2-I2pGKQwStB1TN8NQOQcKdgqc7_0";

function parseYouTubeId(url) {
    if (!url) return null;
    try {
        const u = new URL(url.trim());
        if (u.hostname.endsWith('youtu.be')) return u.pathname.split('/')[1] || null;
        if (u.searchParams.get('v')) return u.searchParams.get('v');
        if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || null;
        if (u.pathname.startsWith('/embed/')) return u.pathname.split('/')[2] || null;
        return null;
    } catch {
        const match = url.trim().match(/(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtu\.be\/embed\/|youtu\.be\/shorts\/)([a-zA-Z0-9_-]{11})/);
        return match ? match[1] : null;
    }
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[m]);
}

async function fetchYouTubeVideoInfo(videoId) {
    const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${videoId}&key=${YOUTUBE_API_KEY}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("API request failed");
    const data = await res.json();
    if (!data.items || data.items.length === 0) throw new Error("Video not found");
    const snippet = data.items[0].snippet;
    return {
        title: snippet.title,
        thumbnail: snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    };
}

async function getYouTubeCardData(videoId) {
    try {
        return await fetchYouTubeVideoInfo(videoId);
    } catch (e) {
        console.warn("Failed to fetch YouTube info, using fallback:", e);
        return {
            title: "YouTube Video",
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
        };
    }
}

function ensureEditableSiblings(element, container) {
    if (!element.parentNode) return;
    // Проверяем следующий сиблинг (только если его вообще нет)
    if (!element.nextSibling) {
        const nextBlock = document.createElement("div");
        nextBlock.innerHTML = "<br>";
        element.parentNode.appendChild(nextBlock);
    }
    // Проверяем предыдущий сиблинг (только если его вообще нет)
    if (!element.previousSibling) {
        const prevBlock = document.createElement("div");
        prevBlock.innerHTML = "<br>";
        element.parentNode.insertBefore(prevBlock, element);
    }
}

function normalizeEditorContent(container) {
    if (!container) return;
    const blocks = container.querySelectorAll('.yt-link-card, .references-separator');
    blocks.forEach(block => {
        ensureEditableSiblings(block, container);
        // Добавляем кнопку удаления для карточек, если её нет
        if (block.classList.contains('yt-link-card') && !block.querySelector('.yt-link-card-delete')) {
            const btn = document.createElement('button');
            btn.className = 'yt-link-card-delete';
            btn.title = 'Удалить';
            btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
            block.insertBefore(btn, block.firstChild);
        }
    });

    // Убеждаемся, что контролы списков нередактируемые и имеют SVG
    container.querySelectorAll('.references-todo-checkbox').forEach(cb => {
        cb.setAttribute('contenteditable', 'false');
        if (!cb.querySelector('svg')) {
            cb.innerHTML = `<svg viewBox="0 0 12 12" fill="none"><path d="M2.5 6.5L4.8 9L9.5 3.5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        }
    });
    container.querySelectorAll('.references-bullet-dot, .references-numbered-num').forEach(el => {
        el.setAttribute('contenteditable', 'false');
    });

    // Обновляем состояние пустоты для отображения плейсхолдеров
    container.querySelectorAll('.references-todo-text, .references-bullet-text, .references-numbered-text').forEach(el => {
        const text = el.textContent.replace(/\u200B/g, '').trim();
        if (!text && (!el.children.length || (el.children.length === 1 && el.children[0].tagName === 'BR'))) {
            el.classList.add('is-empty');
        } else {
            el.classList.remove('is-empty');
        }
    });
}

function createTodoItem(contentHtml = "", checked = false) {
    const item = document.createElement("div");
    item.className = "references-todo-item" + (checked ? " completed" : "");
    item.setAttribute("data-type", "todo");
    if (checked) item.setAttribute("data-checked", "true");

    const checkBtn = document.createElement("span");
    checkBtn.className = "references-todo-checkbox";
    checkBtn.setAttribute("contenteditable", "false");
    checkBtn.title = "Отметить выполненным";
    checkBtn.innerHTML = `<svg viewBox="0 0 12 12" fill="none"><path d="M2.5 6.5L4.8 9L9.5 3.5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const textDiv = document.createElement("div");
    textDiv.className = "references-todo-text";
    textDiv.setAttribute("data-placeholder", "To-do");
    textDiv.innerHTML = contentHtml ? contentHtml : "<br>";
    if (!contentHtml || contentHtml === "<br>") {
        textDiv.classList.add("is-empty");
    }

    item.appendChild(checkBtn);
    item.appendChild(textDiv);
    return item;
}

function createBulletItem(contentHtml = "") {
    const item = document.createElement("div");
    item.className = "references-bullet-item";
    item.setAttribute("data-type", "bullet");

    const dot = document.createElement("span");
    dot.className = "references-bullet-dot";
    dot.setAttribute("contenteditable", "false");
    dot.innerHTML = "&bull;";

    const textDiv = document.createElement("div");
    textDiv.className = "references-bullet-text";
    textDiv.setAttribute("data-placeholder", "List");
    textDiv.innerHTML = contentHtml ? contentHtml : "<br>";
    if (!contentHtml || contentHtml === "<br>") {
        textDiv.classList.add("is-empty");
    }

    item.appendChild(dot);
    item.appendChild(textDiv);
    return item;
}

function createNumberedItem(num = 1, contentHtml = "") {
    const item = document.createElement("div");
    item.className = "references-numbered-item";
    item.setAttribute("data-type", "numbered");
    item.setAttribute("data-num", num);

    const numSpan = document.createElement("span");
    numSpan.className = "references-numbered-num";
    numSpan.setAttribute("contenteditable", "false");
    numSpan.textContent = `${num}.`;

    const textDiv = document.createElement("div");
    textDiv.className = "references-numbered-text";
    textDiv.setAttribute("data-placeholder", "List");
    textDiv.innerHTML = contentHtml ? contentHtml : "<br>";
    if (!contentHtml || contentHtml === "<br>") {
        textDiv.classList.add("is-empty");
    }

    item.appendChild(numSpan);
    item.appendChild(textDiv);
    return item;
}

function getTextContainerAtSelection(range) {
    if (!range) return null;
    let node = range.startContainer;
    if (node.nodeType === Node.TEXT_NODE) {
        node = node.parentNode;
    }
    return node ? node.closest(".references-todo-text, .references-bullet-text, .references-numbered-text") : null;
}

function isCursorAtStartOf(range, container) {
    if (!range || !container || range.startOffset !== 0) return false;
    let node = range.startContainer;
    while (node && node !== container) {
        if (node.previousSibling) return false;
        node = node.parentNode;
    }
    return node === container;
}

function extractTextAfterCursor(range, container) {
    try {
        const afterRange = document.createRange();
        afterRange.setStart(range.startContainer, range.startOffset);
        afterRange.setEnd(container, container.childNodes.length);
        const fragment = afterRange.extractContents();
        const temp = document.createElement("div");
        temp.appendChild(fragment);

        // Очищаем контейнер, если он остался пустым
        const remainingText = container.textContent.replace(/\u200B/g, '').trim();
        if (!remainingText && (!container.children.length || (container.children.length === 1 && container.children[0].tagName === 'BR'))) {
            container.innerHTML = "<br>";
        }

        let extractedHtml = temp.innerHTML.trim();
        if (extractedHtml === "<br>") extractedHtml = "";
        return extractedHtml;
    } catch (e) {
        console.warn("extractTextAfterCursor fallback:", e);
        return "";
    }
}

function focusOnBlock(block) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(block, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
}

function focusAtEndOfBlock(block) {
    const selection = window.getSelection();
    const range = document.createRange();

    let lastNode = block;
    while (lastNode.lastChild) {
        lastNode = lastNode.lastChild;
    }

    if (lastNode.nodeType === Node.TEXT_NODE) {
        range.setStart(lastNode, lastNode.length);
        range.setEnd(lastNode, lastNode.length);
    } else {
        range.selectNodeContents(lastNode);
        range.collapse(false);
    }

    selection.removeAllRanges();
    selection.addRange(range);
}

// DOM Элементы
const videosListContainer = document.getElementById("videosListContainer");
const videoSearch = document.getElementById("videoSearch");
const videoSearchClear = document.getElementById("videoSearchClear");
const btnGroupList = document.getElementById("btnGroupList");
const groupDropdown = document.getElementById("groupDropdown");
const filterButtons = document.querySelectorAll(".tab-btn");

// DOM Элементы детального вида
const detailSidebar = document.getElementById("detailSidebar");
const detailImage = document.getElementById("detailImage");
const detailTitle = document.getElementById("detailTitle");
const detailStatusDot = document.getElementById("detailStatusDot");
const detailStatusSelect = document.getElementById("detailStatusSelect");

const detailTabButtons = document.querySelectorAll(".detail-tab-btn");
const tabPanes = document.querySelectorAll(".tab-pane");

// Элементы вкладок
const infoDescription = document.getElementById("infoDescription");
const infoDescriptionViewer = document.getElementById("infoDescriptionViewer");
const infoTags = document.getElementById("infoTags");
const infoDate = document.getElementById("infoDate");
const infoCreatedDate = document.getElementById("infoCreatedDate");
const referencesContent = document.getElementById("referencesContent");
const videoButtonsContainer = document.getElementById("videoButtonsContainer");
const settingVideoLink = document.getElementById("settingVideoLink");
const btnOpenStudio = document.getElementById("btnOpenStudio");

// Новые динамические элементы кнопок
const btnOpenGlobalButtons = document.getElementById("btnOpenGlobalButtons");
const btnOpenGlobalButtonsHeader = document.getElementById("btnOpenGlobalButtonsHeader");
const globalButtonsModal = document.getElementById("globalButtonsModal");
const btnGlobalButtonsCloseX = document.getElementById("btnGlobalButtonsCloseX");
const btnGlobalButtonsClose = document.getElementById("btnGlobalButtonsClose");
const btnCreateGlobalButton = document.getElementById("btnCreateGlobalButton");
const globalButtonsListContainer = document.getElementById("globalButtonsListContainer");
const btnSelectButtonToAdd = document.getElementById("btnSelectButtonToAdd");
const dropdownAddButtonOptions = document.getElementById("dropdownAddButtonOptions");
const selectedVideoButtonsContainer = document.getElementById("selectedVideoButtonsContainer");

// Элементы модального окна свойств видео
const btnOpenVideoPropertiesModal = document.getElementById("btnOpenVideoPropertiesModal");
const videoPropertiesModal = document.getElementById("videoPropertiesModal");
const btnVideoPropertiesCloseX = document.getElementById("btnVideoPropertiesCloseX");
const btnVideoPropertiesDone = document.getElementById("btnVideoPropertiesDone");

// Элементы модального окна удаления ссылки из описания
const confirmDeleteLinkModal = document.getElementById("confirmDeleteLinkModal");
const btnConfirmDeleteLinkCancel = document.getElementById("btnConfirmDeleteLinkCancel");
const btnConfirmDeleteLinkConfirm = document.getElementById("btnConfirmDeleteLinkConfirm");
let cardToDelete = null;

// Элементы календаря в настройках
const btnDueDate = document.getElementById("btnDueDate");
const dueDateDropdown = document.getElementById("dueDateDropdown");
const calendarMonthYear = document.getElementById("calendarMonthYear");
const calendarDaysGrid = document.getElementById("calendarDaysGrid");
const calPrevMonth = document.getElementById("calPrevMonth");
const calCurrentMonth = document.getElementById("calCurrentMonth");
const calNextMonth = document.getElementById("calNextMonth");
const dueDateBtnText = document.getElementById("dueDateBtnText");
const btnSortList = document.getElementById("btnSortList");
const sortDropdown = document.getElementById("sortDropdown");

let calendarYear = new Date().getFullYear();
let calendarMonth = new Date().getMonth();
let selectedDueDate = ""; // В формате YYYY-MM-DD
let calendarViewDate = new Date();
const cvMonthNames = [
    "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
    "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
];
let currentSort = "manual";
let statsPeriodDays = localStorage.getItem("creatorhub_stats_period") || "28";
if (statsPeriodDays !== "all" && statsPeriodDays !== "ytd" && !String(statsPeriodDays).startsWith("year:")) {
    statsPeriodDays = parseInt(statsPeriodDays, 10);
}

function getSortKey() {
    return `creatorhub_sort_${currentFilter}`;
}

function loadSortForCurrentFilter() {
    currentSort = localStorage.getItem(getSortKey()) || "manual";

    // Update active state on sort button
    if (btnSortList) {
        if (currentSort !== "manual") {
            btnSortList.classList.add("active");
        } else {
            btnSortList.classList.remove("active");
        }
    }

    // Update selected checkmarks in dropdown
    if (sortDropdown) {
        const items = sortDropdown.querySelectorAll(".sort-dropdown-item");
        items.forEach(item => {
            if (item.dataset.sort === currentSort) {
                item.classList.add("selected");
            } else {
                item.classList.remove("selected");
            }
        });
    }
}

function getGroupKey() {
    return `creatorhub_group_${currentFilter}`;
}

function loadGroupForCurrentFilter() {
    currentGroupMode = localStorage.getItem(getGroupKey()) || "none";

    if (btnGroupList) {
        if (currentGroupMode !== "none") {
            btnGroupList.classList.add("active");
        } else {
            btnGroupList.classList.remove("active");
        }
    }

    if (groupDropdown) {
        const items = groupDropdown.querySelectorAll(".group-dropdown-item");
        items.forEach(item => {
            if (item.dataset.group === currentGroupMode) {
                item.classList.add("selected");
            } else {
                item.classList.remove("selected");
            }
        });
    }
}

function saveGroupForCurrentFilter(mode) {
    currentGroupMode = mode;
    localStorage.setItem(getGroupKey(), mode);
}

let currentFiltersList = []; // Array of { id: string, prop: string, op: string, val: string }

function loadFiltersForCurrentFilter() {
    try {
        const stored = localStorage.getItem(`creatorhub_adv_filters_${currentFilter}`);
        currentFiltersList = stored ? JSON.parse(stored) : [];
    } catch (e) {
        currentFiltersList = [];
    }
    updateFilterButtonState();
}

function saveFiltersForCurrentFilter() {
    localStorage.setItem(`creatorhub_adv_filters_${currentFilter}`, JSON.stringify(currentFiltersList));
}

function updateFilterButtonState() {
    const btnFilterList = document.getElementById("btnFilterList");
    if (btnFilterList) {
        if (currentFiltersList.length > 0) {
            btnFilterList.classList.add("active");
        } else {
            btnFilterList.classList.remove("active");
        }
    }
}

function getFilteredVideos() {
    return videos.filter(v => {
        const matchesSearch = v.title.toLowerCase().includes(searchQuery);

        let matchesTab = false;
        if (currentMenuRoute === "trash") {
            matchesTab = v.deleted === true;
        } else {
            const matchesFilter = currentFilter === "all" || (v.status || "idea") === currentFilter;
            matchesTab = matchesFilter && !v.deleted;
        }

        if (!matchesSearch || !matchesTab) {
            return false;
        }

        // Фильтрация по каналу
        if (channels && channels.length > 0 && currentChannelId) {
            if (currentChannelId === "no_channel") {
                const matchesChannel = !v.channelId || !channels.some(ch => ch.id === v.channelId);
                if (!matchesChannel) return false;
            } else {
                const matchesChannel = (v.channelId === currentChannelId);
                if (!matchesChannel) return false;
            }
        }

        // Apply advanced rules filters
        for (const rule of currentFiltersList) {
            if (rule.active === false) {
                continue;
            }
            const isShorts = !!(v.title && v.title.startsWith('* '));
            const videoTags = v.tags || [];

            if (rule.prop === "format") {
                const targetVal = rule.val; // "shorts" or "regular"
                const videoVal = isShorts ? "shorts" : "regular";

                if (rule.op === "eq") {
                    if (videoVal !== targetVal) return false;
                } else if (rule.op === "neq") {
                    if (videoVal === targetVal) return false;
                }
            } else if (rule.prop === "tags") {
                if (rule.op === "contains") {
                    if (!videoTags.includes(rule.val)) return false;
                } else if (rule.op === "not_contains") {
                    if (videoTags.includes(rule.val)) return false;
                } else if (rule.op === "is_empty") {
                    if (videoTags.length > 0) return false;
                } else if (rule.op === "is_not_empty") {
                    if (videoTags.length === 0) return false;
                }
            }
        }

        return true;
    });
}

function saveSortForCurrentFilter(sortVal) {
    localStorage.setItem(getSortKey(), sortVal);
}

function renderFilterDropdown() {
    const filterDropdown = document.getElementById("filterDropdown");
    if (!filterDropdown) return;

    // Get all unique tags of videos in the current tab/filter
    const tabVideos = videos.filter(v => {
        if (currentMenuRoute === "trash") {
            return v.deleted === true;
        } else {
            const matchesFilter = currentFilter === "all" || v.status === currentFilter;
            return matchesFilter && !v.deleted;
        }
    });

    const uniqueTags = [];
    tabVideos.forEach(v => {
        if (v.tags && Array.isArray(v.tags)) {
            v.tags.forEach(tag => {
                const trimmed = tag.trim();
                if (trimmed && !uniqueTags.includes(trimmed)) {
                    uniqueTags.push(trimmed);
                }
            });
        }
    });
    uniqueTags.sort((a, b) => a.localeCompare(b));

    // HTML template
    let html = `
        <div class="filter-rules-container" id="filterRulesContainer">
    `;

    if (currentFiltersList.length === 0) {
        html += `
            <div style="font-size: 0.8rem; color: var(--ch-text-gray); padding: 8px; text-align: center;">
                Нет активных фильтров
            </div>
        `;
    } else {
        currentFiltersList.forEach((rule, index) => {
            html += `
                <div class="filter-rule-row" data-index="${index}" style="${rule.active === false ? 'opacity: 0.55;' : ''}">
                    <!-- Включение/выключение -->
                    <input type="checkbox" class="filter-rule-active-checkbox" ${rule.active !== false ? "checked" : ""} title="Включить/выключить фильтр" style="cursor: pointer; accent-color: var(--ch-purple); margin: 0; flex-shrink: 0; width: 14px; height: 14px;">
                    
                    <!-- Свойство -->
                    <select class="filter-rule-select select-prop" style="flex: 1.2;">
                        <option value="format" ${rule.prop === "format" ? "selected" : ""}>Формат</option>
                        <option value="tags" ${rule.prop === "tags" ? "selected" : ""}>Теги</option>
                    </select>
                    
                    <!-- Оператор -->
                    <select class="filter-rule-select select-op" style="flex: 1.5;">
            `;

            if (rule.prop === "format") {
                html += `
                    <option value="eq" ${rule.op === "eq" ? "selected" : ""}>равен</option>
                    <option value="neq" ${rule.op === "neq" ? "selected" : ""}>не равен</option>
                `;
            } else {
                html += `
                    <option value="contains" ${rule.op === "contains" ? "selected" : ""}>содержит</option>
                    <option value="not_contains" ${rule.op === "not_contains" ? "selected" : ""}>не содержит</option>
                    <option value="is_empty" ${rule.op === "is_empty" ? "selected" : ""}>пустой</option>
                    <option value="is_not_empty" ${rule.op === "is_not_empty" ? "selected" : ""}>не пустой</option>
                `;
            }

            html += `
                    </select>
                    
                    <!-- Значение -->
            `;

            const showVal = rule.op !== "is_empty" && rule.op !== "is_not_empty";
            if (showVal) {
                html += `
                    <select class="filter-rule-select select-val" style="flex: 1.8;">
                `;

                if (rule.prop === "format") {
                    html += `
                        <option value="shorts" ${rule.val === "shorts" ? "selected" : ""}>Shorts</option>
                        <option value="regular" ${rule.val === "regular" ? "selected" : ""}>Длинное видео</option>
                    `;
                } else {
                    if (uniqueTags.length === 0) {
                        html += `<option value="">(нет тегов)</option>`;
                    } else {
                        uniqueTags.forEach(tag => {
                            html += `<option value="${escapeHtml(tag)}" ${rule.val === tag ? "selected" : ""}>${escapeHtml(tag)}</option>`;
                        });
                    }
                }

                html += `
                    </select>
                `;
            } else {
                html += `
                    <div style="flex: 1.8;"></div>
                `;
            }

            html += `
                    <button class="btn-remove-rule" title="Удалить правило">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                </div>
            `;
        });
    }

    html += `
        </div>
        <div class="filter-dropdown-actions">
            <button class="btn-add-rule-btn" id="btnAddFilterRule">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                </svg>
                Добавить фильтр
            </button>
            ${currentFiltersList.length > 0 ? `
                <button class="btn-clear-rules-btn" id="btnClearFilterRules">Сбросить все</button>
            ` : ""}
        </div>
    `;

    filterDropdown.innerHTML = html;

    // Add event listeners for dynamic changes
    const rows = filterDropdown.querySelectorAll(".filter-rule-row");
    rows.forEach(row => {
        const index = parseInt(row.dataset.index, 10);
        const rule = currentFiltersList[index];

        const toggleActive = row.querySelector(".filter-rule-active-checkbox");
        const selectProp = row.querySelector(".select-prop");
        const selectOp = row.querySelector(".select-op");
        const selectVal = row.querySelector(".select-val");
        const btnRemove = row.querySelector(".btn-remove-rule");

        toggleActive.addEventListener("change", (e) => {
            rule.active = e.target.checked;
            saveFiltersForCurrentFilter();
            updateFilterButtonState();
            renderVideosList();
            renderFilterDropdown();
        });

        selectProp.addEventListener("change", (e) => {
            const nextProp = e.target.value;
            rule.prop = nextProp;
            // Set defaults when property changes
            if (nextProp === "format") {
                rule.op = "eq";
                rule.val = "shorts";
            } else {
                rule.op = "contains";
                rule.val = uniqueTags.length > 0 ? uniqueTags[0] : "";
            }
            saveFiltersForCurrentFilter();
            updateFilterButtonState();
            renderVideosList();
            renderFilterDropdown();
        });

        if (selectOp) {
            selectOp.addEventListener("change", (e) => {
                const nextOp = e.target.value;
                rule.op = nextOp;
                // If operator became empty/not_empty, clear value
                if (nextOp === "is_empty" || nextOp === "is_not_empty") {
                    rule.val = "";
                } else if (!rule.val) {
                    if (rule.prop === "format") {
                        rule.val = "shorts";
                    } else {
                        rule.val = uniqueTags.length > 0 ? uniqueTags[0] : "";
                    }
                }
                saveFiltersForCurrentFilter();
                updateFilterButtonState();
                renderVideosList();
                renderFilterDropdown();
            });
        }

        if (selectVal) {
            selectVal.addEventListener("change", (e) => {
                rule.val = e.target.value;
                saveFiltersForCurrentFilter();
                updateFilterButtonState();
                renderVideosList();
            });
        }

        btnRemove.addEventListener("click", () => {
            currentFiltersList.splice(index, 1);
            saveFiltersForCurrentFilter();
            updateFilterButtonState();
            renderVideosList();
            renderFilterDropdown();
        });
    });

    const btnAddFilterRule = filterDropdown.querySelector("#btnAddFilterRule");
    btnAddFilterRule.addEventListener("click", () => {
        // Add default rule: tags is not empty, active: true
        currentFiltersList.push({
            id: Math.random().toString(36).substr(2, 9),
            prop: "tags",
            op: "is_not_empty",
            val: "",
            active: true
        });
        saveFiltersForCurrentFilter();
        updateFilterButtonState();
        renderVideosList();
        renderFilterDropdown();
    });

    const btnClearFilterRules = filterDropdown.querySelector("#btnClearFilterRules");
    if (btnClearFilterRules) {
        btnClearFilterRules.addEventListener("click", () => {
            currentFiltersList = [];
            saveFiltersForCurrentFilter();
            updateFilterButtonState();
            renderVideosList();
            renderFilterDropdown();
        });
    }
}

// Инициализация
document.addEventListener("DOMContentLoaded", () => {
    if (typeof loadTagConfigs === "function") {
        loadTagConfigs();
    }
    loadGlobalButtons();
    if (typeof initVideoDetailMobileBottomSheet === "function") {
        initVideoDetailMobileBottomSheet();
    }

    window.addEventListener("hashchange", handleHashRoute);
    handleHashRoute();

    // Восстанавливаем десктопное отображение при масштабировании экрана
    window.addEventListener("resize", () => {
        const overlay = document.getElementById("detailSidebarOverlay");
        if (window.innerWidth > 900) {
            if (overlay) overlay.style.display = "none";
            if (detailSidebar) {
                detailSidebar.classList.remove("active", "expanded", "collapsed");
                detailSidebar.style.transform = "";

                // Отображаем сайдбар только если выбран соответствующий маршрут
                if (currentMenuRoute === "videos" || currentMenuRoute === "trash") {
                    detailSidebar.style.display = "flex";
                    if (detailSidebarResizer) detailSidebarResizer.style.display = "block";
                } else {
                    detailSidebar.style.display = "none";
                    if (detailSidebarResizer) detailSidebarResizer.style.display = "none";
                }
            }

            const sidebarOverlay = document.getElementById("sidebarOverlay");
            const sidebar = document.querySelector(".sidebar");
            if (sidebarOverlay) sidebarOverlay.classList.remove("active");
            if (sidebar) {
                sidebar.classList.remove("active");
                sidebar.style.display = "flex";
            }
        } else {
            if (detailSidebarResizer) detailSidebarResizer.style.display = "none";
            if (detailSidebar && !detailSidebar.classList.contains("active")) {
                detailSidebar.style.display = "none";
            }
        }
        updateCarouselScrollArrows();
    });

    const btnCarouselNext = document.getElementById("btnCarouselNext");
    if (btnCarouselNext) {
        btnCarouselNext.addEventListener("click", () => {
            const carousel = document.getElementById("videoButtonsContainer");
            if (carousel) {
                carousel.scrollBy({ left: 120, behavior: "smooth" });
            }
        });
    }
    const btnCarouselPrev = document.getElementById("btnCarouselPrev");
    if (btnCarouselPrev) {
        btnCarouselPrev.addEventListener("click", () => {
            const carousel = document.getElementById("videoButtonsContainer");
            if (carousel) {
                carousel.scrollBy({ left: -120, behavior: "smooth" });
            }
        });
    }
    const carouselEl = document.getElementById("videoButtonsContainer");
    if (carouselEl) {
        carouselEl.addEventListener("scroll", updateCarouselScrollArrows);
    }
    // Сортировка списка
    if (btnSortList) {
        btnSortList.addEventListener("click", (e) => {
            e.stopPropagation();
            if (sortDropdown.style.display === "none" || !sortDropdown.style.display) {
                // Adjust position dynamically depending on screen placement
                const btnRect = btnSortList.getBoundingClientRect();
                if (btnRect.left < window.innerWidth / 2) {
                    sortDropdown.style.left = "0";
                    sortDropdown.style.right = "auto";
                } else {
                    sortDropdown.style.left = "auto";
                    sortDropdown.style.right = "0";
                }
                sortDropdown.style.display = "flex";
                if (filterDropdown) filterDropdown.style.display = "none";
            } else {
                sortDropdown.style.display = "none";
            }
        });
    }

    // Фильтры списка
    const btnFilterList = document.getElementById("btnFilterList");
    const filterDropdown = document.getElementById("filterDropdown");

    if (btnFilterList) {
        btnFilterList.addEventListener("click", (e) => {
            e.stopPropagation();
            if (filterDropdown.style.display === "none" || !filterDropdown.style.display) {
                // Adjust position dynamically depending on screen placement
                const btnRect = btnFilterList.getBoundingClientRect();
                if (btnRect.left < window.innerWidth / 2) {
                    filterDropdown.style.left = "0";
                    filterDropdown.style.right = "auto";
                } else {
                    filterDropdown.style.left = "auto";
                    filterDropdown.style.right = "0";
                }
                renderFilterDropdown();
                filterDropdown.style.display = "flex";
                if (sortDropdown) sortDropdown.style.display = "none";
            } else {
                filterDropdown.style.display = "none";
            }
        });
    }

    // Переключение режимов отображения (список/сетка)
    const btnListView = document.getElementById("btnListView");
    const btnGridView = document.getElementById("btnGridView");
    if (btnListView) {
        btnListView.addEventListener("click", () => {
            setViewMode("list");
        });
    }
    if (btnGridView) {
        btnGridView.addEventListener("click", () => {
            setViewMode("grid");
        });
    }
    initViewTogglesDragGesture();
    requestAnimationFrame(() => updateViewTogglesIndicator());

    // Группировка списка
    if (btnGroupList) {
        btnGroupList.addEventListener("click", (e) => {
            e.stopPropagation();
            if (groupDropdown.style.display === "none" || !groupDropdown.style.display) {
                const btnRect = btnGroupList.getBoundingClientRect();
                if (btnRect.left < window.innerWidth / 2) {
                    groupDropdown.style.left = "0";
                    groupDropdown.style.right = "auto";
                } else {
                    groupDropdown.style.left = "auto";
                    groupDropdown.style.right = "0";
                }
                groupDropdown.style.display = "flex";
                if (filterDropdown) filterDropdown.style.display = "none";
                if (sortDropdown) sortDropdown.style.display = "none";
            } else {
                groupDropdown.style.display = "none";
            }
        });
    }

    if (groupDropdown) {
        loadGroupForCurrentFilter();
        const groupItems = groupDropdown.querySelectorAll(".group-dropdown-item");
        groupItems.forEach(item => {
            item.addEventListener("click", (e) => {
                e.stopPropagation();
                saveGroupForCurrentFilter(item.dataset.group);
                loadGroupForCurrentFilter();
                groupDropdown.style.display = "none";
                renderVideosList();
            });
        });
    }

    // Закрытие дропдауна сортировки, фильтрации и группировки при клике вне их
    document.addEventListener("click", (e) => {
        if (sortDropdown && btnSortList && !btnSortList.contains(e.target) && !sortDropdown.contains(e.target)) {
            if (document.body.contains(e.target)) {
                sortDropdown.style.display = "none";
            }
        }
        if (filterDropdown && btnFilterList && !btnFilterList.contains(e.target) && !filterDropdown.contains(e.target)) {
            if (document.body.contains(e.target)) {
                filterDropdown.style.display = "none";
            }
        }
        if (groupDropdown && btnGroupList && !btnGroupList.contains(e.target) && !groupDropdown.contains(e.target)) {
            if (document.body.contains(e.target)) {
                groupDropdown.style.display = "none";
            }
        }
    });

    // Выбор периода статистики
    const btnPeriodSelect = document.getElementById("btnPeriodSelect");
    const periodDropdown = document.getElementById("periodDropdown");
    const periodSelectText = document.getElementById("periodSelectText");
    const periodOptYtd = document.getElementById("periodOptYtd");

    if (periodOptYtd) {
        periodOptYtd.textContent = `С 1 янв. ${new Date().getFullYear()}`;
    }

    if (btnPeriodSelect) {
        btnPeriodSelect.addEventListener("click", (e) => {
            e.stopPropagation();
            if (periodDropdown.style.display === "none" || !periodDropdown.style.display) {
                periodDropdown.style.display = "flex";
            } else {
                periodDropdown.style.display = "none";
            }
        });
    }

    document.addEventListener("click", (e) => {
        if (periodDropdown && !btnPeriodSelect.contains(e.target) && !periodDropdown.contains(e.target)) {
            periodDropdown.style.display = "none";
        }
    });

    if (periodDropdown) {
        const syncSelectedPeriodUI = () => {
            const allItems = periodDropdown.querySelectorAll(".period-dropdown-item");
            allItems.forEach(item => {
                const raw = item.dataset.days;
                const daysVal = (raw === "all" || raw === "ytd" || (raw && raw.startsWith("year:"))) ? raw : parseInt(raw, 10);
                if (daysVal === statsPeriodDays) {
                    item.classList.add("selected");
                    if (periodSelectText) {
                        periodSelectText.textContent = item.textContent;
                    }
                } else {
                    item.classList.remove("selected");
                }
            });
        };
        window.syncSelectedPeriodUI = syncSelectedPeriodUI;
        syncSelectedPeriodUI();

        periodDropdown.addEventListener("click", (e) => {
            const item = e.target.closest(".period-dropdown-item");
            if (!item) return;
            e.stopPropagation();
            const raw = item.dataset.days;
            const daysVal = (raw === "all" || raw === "ytd" || (raw && raw.startsWith("year:"))) ? raw : parseInt(raw, 10);
            statsPeriodDays = daysVal;
            localStorage.setItem("creatorhub_stats_period", statsPeriodDays);

            syncSelectedPeriodUI();
            periodDropdown.style.display = "none";
            updateStatsCounters();
        });
    }

    loadSortForCurrentFilter();
    loadGroupForCurrentFilter();

    if (sortDropdown) {
        const items = sortDropdown.querySelectorAll(".sort-dropdown-item");
        items.forEach(item => {
            item.addEventListener("click", (e) => {
                e.stopPropagation();
                currentSort = item.dataset.sort;
                saveSortForCurrentFilter(currentSort);

                items.forEach(i => i.classList.remove("selected"));
                item.classList.add("selected");

                if (currentSort !== "manual") {
                    btnSortList.classList.add("active");
                } else {
                    btnSortList.classList.remove("active");
                }

                sortDropdown.style.display = "none";
                renderVideosList();
            });
        });
    }
    // Случайное приветствие
    const subtitles = [
        "Давай сделаем сегодня что-то крутое.",
        "Вот что происходит с твоим контентом сегодня."
    ];
    const welcomeSubtitle = document.getElementById("welcomeSubtitle");
    if (welcomeSubtitle) {
        welcomeSubtitle.textContent = subtitles[Math.floor(Math.random() * subtitles.length)];
    }

    renderVideosList();

    // Выбираем первое видео по умолчанию (отключено по запросу пользователя)



    // Функция переключения видимости кнопки очистки поиска
    function updateSearchClearVisibility() {
        if (videoSearchClear && videoSearch) {
            videoSearchClear.style.display = videoSearch.value.trim().length > 0 ? "flex" : "none";
        }
    }

    // Слушатели поиска и фильтров
    if (videoSearch) {
        videoSearch.addEventListener("input", (e) => {
            searchQuery = e.target.value.toLowerCase();
            updateSearchClearVisibility();
            renderVideosList();
        });
        updateSearchClearVisibility();
    }

    if (videoSearchClear) {
        videoSearchClear.addEventListener("click", () => {
            if (videoSearch) {
                videoSearch.value = "";
                searchQuery = "";
                updateSearchClearVisibility();
                renderVideosList();
                videoSearch.focus();
            }
        });
    }

    filterButtons.forEach(btn => {
        btn.addEventListener("click", () => {
            const filterVal = btn.dataset.filter;
            if (currentFilter !== filterVal) {
                updateHashRoute(filterVal, currentChannelId);
            }
        });
    });

    initFiltersTabsDragGesture();
    requestAnimationFrame(() => updateFiltersTabsIndicator());

    // Горизонтальный скролл каналов колесом мыши
    const channelsRowEl = document.getElementById("channelsSwitcherRow");
    if (channelsRowEl) {
        channelsRowEl.addEventListener("wheel", (e) => {
            if (channelsRowEl.scrollWidth > channelsRowEl.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                channelsRowEl.scrollLeft += e.deltaY;
            }
        }, { passive: false });
    }

    // Слушатели переключения детальных вкладок
    detailTabButtons.forEach(btn => {
        btn.addEventListener("click", () => {
            detailTabButtons.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");

            const activeTab = btn.dataset.tab;
            tabPanes.forEach(pane => {
                pane.classList.remove("active");
                if (pane.id === `pane-${activeTab}`) {
                    pane.classList.add("active");
                }
            });
        });
    });

    // Слушатель выбора статуса справа
    if (detailStatusSelect) {
        detailStatusSelect.addEventListener("change", async (e) => {
            if (!selectedVideo) return;
            const newStatus = e.target.value;
            let statusText = "Идея";
            if (newStatus === "in_progress") statusText = "Черновик";
            else if (newStatus === "editing") statusText = "В процессе";
            else if (newStatus === "published") statusText = "Опубликовано";

            selectedVideo.status = newStatus;
            selectedVideo.statusText = statusText;

            // Обновляем цвет точки статуса и класс селекта
            detailStatusDot.className = `status-dot ${newStatus}`;
            if (detailStatusSelect) {
                detailStatusSelect.className = `status-select ${newStatus}`;
            }
            updateSidebarStatusPill(newStatus);
            updateDetailThumbnailPlaceholder();

            if (currentUid) {
                try {
                    await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                        status: newStatus,
                        statusText: statusText
                    });
                } catch (err) {
                    console.error("Ошибка при обновлении статуса в Firestore:", err);
                }
            } else {
                localStorage.setItem("local_videos", JSON.stringify(videos));
                renderVideosList();
            }
        });
    }

    // Клик по заголовку в сайдбаре для быстрого редактирования
    if (detailTitle) {
        detailTitle.addEventListener("click", () => {
            if (!selectedVideo) return;
            if (detailTitle.getAttribute("contenteditable") === "true") return; // уже редактируется

            const oldTitle = selectedVideo.title || "";
            detailTitle.textContent = oldTitle;
            detailTitle.setAttribute("contenteditable", "true");
            detailTitle.focus();

            // Выделяем весь текст в contenteditable
            const range = document.createRange();
            range.selectNodeContents(detailTitle);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);

            let committed = false;
            async function commitRename() {
                if (committed) return;
                committed = true;

                detailTitle.removeAttribute("contenteditable");
                const newTitle = detailTitle.textContent.trim() || oldTitle;
                detailTitle.innerHTML = formatVideoTitle(newTitle);

                if (newTitle !== oldTitle) {
                    selectedVideo.title = newTitle;
                    syncVideoWhiteboardTitle(selectedVideo.id, newTitle);

                    if (currentUid) {
                        try {
                            await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                                title: newTitle
                            });
                        } catch (err) {
                            console.error("Ошибка при обновлении названия в Firestore:", err);
                        }
                    } else {
                        const v = videos.find(video => video.id === selectedVideo.id);
                        if (v) {
                            v.title = newTitle;
                            localStorage.setItem("local_videos", JSON.stringify(videos));
                            renderVideosList();
                        }
                    }
                }
            }

            // Используем { once: true } чтобы избежать дублирования
            detailTitle.addEventListener("blur", commitRename, { once: true });

            detailTitle.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault(); // Запрещаем перенос строки
                    detailTitle.blur();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    detailTitle.innerHTML = formatVideoTitle(oldTitle);
                    detailTitle.blur();
                }
            });
        });
    }

    // Показ/скрытие календаря публикации в настройках
    if (btnDueDate) {
        btnDueDate.addEventListener("click", (e) => {
            e.stopPropagation();
            if (dueDateDropdown.style.display === "none") {
                dueDateDropdown.style.display = "block";

                // Умное позиционирование календаря (сверху/снизу в зависимости от свободного места)
                const rect = btnDueDate.getBoundingClientRect();
                const dropdownHeight = 310;
                const spaceBelow = window.innerHeight - rect.bottom;

                if (spaceBelow < dropdownHeight && rect.top > dropdownHeight) {
                    dueDateDropdown.style.top = "auto";
                    dueDateDropdown.style.bottom = "calc(100% + 6px)";
                } else {
                    dueDateDropdown.style.top = "calc(100% + 6px)";
                    dueDateDropdown.style.bottom = "auto";
                }

                renderCalendarGrid();
            } else {
                dueDateDropdown.style.display = "none";
            }
        });
    }

    // Кнопка очистки даты публикации
    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.addEventListener("click", (e) => {
            e.stopPropagation();
            clearDueDate();
        });
    }

    // Скрытие календаря при клике в любое другое место
    document.addEventListener("click", (e) => {
        if (dueDateDropdown && btnDueDate && !btnDueDate.contains(e.target) && !dueDateDropdown.contains(e.target) && (!btnClearDueDate || !btnClearDueDate.contains(e.target))) {
            dueDateDropdown.style.display = "none";
        }
    });

    // Навигация по месяцам календаря
    if (calPrevMonth) {
        calPrevMonth.addEventListener('click', (e) => {
            e.stopPropagation();
            calendarMonth--;
            if (calendarMonth < 0) {
                calendarMonth = 11;
                calendarYear--;
            }
            renderCalendarGrid();
        });
    }
    if (calNextMonth) {
        calNextMonth.addEventListener('click', (e) => {
            e.stopPropagation();
            calendarMonth++;
            if (calendarMonth > 11) {
                calendarMonth = 0;
                calendarYear++;
            }
            renderCalendarGrid();
        });
    }
    if (calCurrentMonth) {
        calCurrentMonth.addEventListener('click', (e) => {
            e.stopPropagation();
            calendarYear = new Date().getFullYear();
            calendarMonth = new Date().getMonth();
            renderCalendarGrid();
        });
    }

    // Сохранение описания при изменении и логика переключения Viewer/Textarea
    if (infoDescriptionViewer && infoDescription) {
        infoDescriptionViewer.addEventListener("click", (e) => {
            if (e.target.tagName === "A") {
                return; // Разрешаем переход по ссылке
            }
            infoDescriptionViewer.style.display = "none";
            infoDescription.style.display = "block";
            infoDescription.focus();
        });

        infoDescription.addEventListener("blur", async () => {
            infoDescription.style.display = "none";
            infoDescriptionViewer.style.display = "block";

            const newDesc = infoDescription.value;
            if (!selectedVideo) return;
            selectedVideo.description = newDesc;
            updateDescriptionViewer(newDesc);

            if (currentUid) {
                try {
                    await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                        description: newDesc
                    });
                } catch (err) {
                    console.error("Ошибка при сохранении описания в Firestore:", err);
                }
            } else {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }
        });
    }

    // Просмотр обложки в полный размер (лайтбокс) при клике
    if (detailImage) {
        detailImage.addEventListener("click", () => {
            if (selectedVideo && selectedVideo.thumbnail) {
                openImageLightbox(selectedVideo.thumbnail);
            }
        });
    }

    // === NOTION-LIKE SLASH COMMAND MENU ДЛЯ ОПИСАНИЯ ВИДЕО ===
    const slashMenuEl = document.getElementById("slashCommandMenu");
    const slashMenuItemsEl = document.getElementById("slashMenuItems");
    const slashMenuSearchLabel = document.getElementById("slashMenuSearchLabel");
    let slashContext = null;
    let filteredSlashCommands = [];
    let activeSlashIndex = 0;

    const SLASH_COMMANDS = [
        {
            id: "todo",
            title: "To-do list",
            desc: "Сделать туду-лист с чекбоксом",
            shortcut: "[]",
            icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="3"></rect><path d="M7 12l2.5 2.5 5-5"></path></svg>`,
            keywords: ["todo", "to-do", "туду", "туду-лист", "сделать туду-лист", "задача", "задачи", "список задач", "чеклист", "чек", "галочка", "check", "task", "list", "[]"],
            action: (blockEl, remainingHtml) => {
                const clean = remainingHtml.replace(/<br\s*\/?>/gi, '').replace(/\u200B/g, '').trim();
                const newTodo = createTodoItem(clean ? remainingHtml : "");
                blockEl.parentNode.replaceChild(newTodo, blockEl);
                const textDiv = newTodo.querySelector(".references-todo-text");
                focusAtEndOfBlock(textDiv);
            }
        },
        {
            id: "bullet",
            title: "Bulleted list",
            desc: "Буллет-лист (маркированный)",
            shortcut: "•",
            icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="9" y1="6" x2="20" y2="6"></line><line x1="9" y1="12" x2="20" y2="12"></line><line x1="9" y1="18" x2="20" y2="18"></line><circle cx="4" cy="6" r="1.5" fill="currentColor"></circle><circle cx="4" cy="12" r="1.5" fill="currentColor"></circle><circle cx="4" cy="18" r="1.5" fill="currentColor"></circle></svg>`,
            keywords: ["bullet", "bulleted", "буллет", "булет", "буллет-лист", "булет-лист", "маркированный", "список", "точка", "list", "ul", "•", "-"],
            action: (blockEl, remainingHtml) => {
                const clean = remainingHtml.replace(/<br\s*\/?>/gi, '').replace(/\u200B/g, '').trim();
                const newBullet = createBulletItem(clean ? remainingHtml : "");
                blockEl.parentNode.replaceChild(newBullet, blockEl);
                const textDiv = newBullet.querySelector(".references-bullet-text");
                focusAtEndOfBlock(textDiv);
            }
        },
        {
            id: "divider",
            title: "Divider",
            desc: "Разделитель (линия)",
            shortcut: "---",
            icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line></svg>`,
            keywords: ["divider", "разделитель", "черта", "линия", "полоса", "сепаратор", "hr", "separator", "line", "---"],
            action: (blockEl) => {
                const hr = document.createElement("hr");
                hr.setAttribute("contenteditable", "false");
                hr.className = "references-separator";
                const clean = blockEl.textContent.replace(/\u200B/g, '').trim();
                if (clean === "") {
                    blockEl.parentNode.replaceChild(hr, blockEl);
                } else {
                    blockEl.parentNode.insertBefore(hr, blockEl.nextSibling);
                }
                ensureEditableSiblings(hr, referencesContent);
                if (hr.nextSibling) {
                    focusOnBlock(hr.nextSibling);
                }
            }
        },
        {
            id: "numbered",
            title: "Numbered list",
            desc: "Нумерованный список",
            shortcut: "1.",
            icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="10" y1="6" x2="21" y2="6"></line><line x1="10" y1="12" x2="21" y2="12"></line><line x1="10" y1="18" x2="21" y2="18"></line><path d="M4 6h1v4"></path><path d="M4 10h2"></path><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"></path></svg>`,
            keywords: ["numbered", "number", "нумерованный", "цифры", "числовой", "список", "1.", "ol"],
            action: (blockEl, remainingHtml) => {
                const clean = remainingHtml.replace(/<br\s*\/?>/gi, '').replace(/\u200B/g, '').trim();
                const newNum = createNumberedItem(1, clean ? remainingHtml : "");
                blockEl.parentNode.replaceChild(newNum, blockEl);
                const textDiv = newNum.querySelector(".references-numbered-text");
                focusAtEndOfBlock(textDiv);
            }
        }
    ];

    function isSlashMenuOpen() {
        return slashMenuEl && slashMenuEl.style.display !== "none";
    }

    function hideSlashMenu() {
        if (slashMenuEl) {
            slashMenuEl.style.display = "none";
        }
        slashContext = null;
    }

    function updateSlashActiveHighlight() {
        if (!slashMenuItemsEl) return;
        const items = slashMenuItemsEl.querySelectorAll(".slash-menu-item");
        items.forEach((item, idx) => {
            if (idx === activeSlashIndex) {
                item.classList.add("active");
                item.scrollIntoView({ block: "nearest" });
            } else {
                item.classList.remove("active");
            }
        });
    }

    function renderSlashMenu(query) {
        if (!slashMenuItemsEl) return;
        if (slashMenuSearchLabel) {
            slashMenuSearchLabel.textContent = query ? `Поиск: "${query}"` : "Type to search";
        }

        if (filteredSlashCommands.length === 0) {
            slashMenuItemsEl.innerHTML = `<div class="slash-menu-empty">Ничего не найдено</div>`;
            return;
        }

        slashMenuItemsEl.innerHTML = filteredSlashCommands.map((cmd, idx) => `
            <div class="slash-menu-item ${idx === activeSlashIndex ? 'active' : ''}" data-index="${idx}">
                <span class="slash-menu-item-icon">${cmd.icon}</span>
                <div class="slash-menu-item-info">
                    <span class="slash-menu-item-title">${escapeHtml(cmd.title)}</span>
                    <span class="slash-menu-item-desc">${escapeHtml(cmd.desc)}</span>
                </div>
                <span class="slash-menu-item-shortcut">${escapeHtml(cmd.shortcut)}</span>
            </div>
        `).join("");
    }

    function filterSlashCommands(query) {
        const q = (query || "").toLowerCase().trim();
        if (!q) {
            filteredSlashCommands = [...SLASH_COMMANDS];
        } else {
            filteredSlashCommands = SLASH_COMMANDS.filter(cmd => {
                return cmd.title.toLowerCase().includes(q) ||
                    cmd.desc.toLowerCase().includes(q) ||
                    cmd.shortcut.toLowerCase().includes(q) ||
                    cmd.keywords.some(k => k.toLowerCase().includes(q));
            });
        }
        activeSlashIndex = 0;
    }

    function showSlashMenu(range, query, textNode, slashIndex) {
        if (!slashMenuEl) return;

        filterSlashCommands(query);
        renderSlashMenu(query);

        slashContext = {
            range: range.cloneRange(),
            query,
            textNode,
            slashIndex
        };

        slashMenuEl.style.display = "flex";

        let rect = range.getBoundingClientRect();
        if ((rect.width === 0 && rect.height === 0) || (rect.top === 0 && rect.bottom === 0)) {
            const parent = textNode.parentElement || referencesContent;
            if (parent) {
                rect = parent.getBoundingClientRect();
            }
        }

        const menuWidth = 270;
        const menuHeight = slashMenuEl.offsetHeight || 260;

        let left = rect.left;
        let top = rect.bottom + 6;

        if (left + menuWidth > window.innerWidth - 12) {
            left = window.innerWidth - menuWidth - 12;
        }
        if (left < 12) {
            left = 12;
        }

        if (top + menuHeight > window.innerHeight - 12) {
            top = rect.top - menuHeight - 6;
        }
        if (top < 12) {
            top = 12;
        }

        slashMenuEl.style.left = `${Math.round(left)}px`;
        slashMenuEl.style.top = `${Math.round(top)}px`;
    }

    function selectNextSlashItem() {
        if (!filteredSlashCommands.length) return;
        activeSlashIndex = (activeSlashIndex + 1) % filteredSlashCommands.length;
        updateSlashActiveHighlight();
    }

    function selectPrevSlashItem() {
        if (!filteredSlashCommands.length) return;
        activeSlashIndex = (activeSlashIndex - 1 + filteredSlashCommands.length) % filteredSlashCommands.length;
        updateSlashActiveHighlight();
    }

    function executeActiveSlashItem() {
        if (!filteredSlashCommands.length || activeSlashIndex < 0 || activeSlashIndex >= filteredSlashCommands.length) return;
        executeSlashCommand(filteredSlashCommands[activeSlashIndex]);
    }

    function executeSlashCommand(cmd) {
        if (!slashContext) return;
        const { textNode, slashIndex, query } = slashContext;
        hideSlashMenu();

        if (!textNode || !textNode.parentNode) return;

        // Находим непосредственного потомка referencesContent
        let blockEl = textNode;
        while (blockEl && blockEl.parentNode && blockEl.parentNode !== referencesContent) {
            blockEl = blockEl.parentNode;
        }
        if (!blockEl || blockEl === referencesContent) {
            const wrapper = document.createElement("div");
            referencesContent.insertBefore(wrapper, textNode);
            wrapper.appendChild(textNode);
            blockEl = wrapper;
        } else if (blockEl.nodeType === Node.TEXT_NODE) {
            const wrapper = document.createElement("div");
            blockEl.parentNode.insertBefore(wrapper, blockEl);
            wrapper.appendChild(blockEl);
            blockEl = wrapper;
        }

        // Удаляем слэш и поисковый запрос из текста
        const fullText = textNode.textContent || "";
        const before = fullText.slice(0, slashIndex);
        const after = fullText.slice(slashIndex + 1 + query.length);
        textNode.textContent = before + after;

        // Извлекаем оставшееся содержимое блока
        let remainingHtml = "";
        const innerTextDiv = blockEl.querySelector(".references-todo-text, .references-bullet-text, .references-numbered-text");
        if (innerTextDiv) {
            remainingHtml = innerTextDiv.innerHTML;
        } else {
            remainingHtml = blockEl.innerHTML;
        }

        cmd.action(blockEl, remainingHtml);
        referencesContent.dispatchEvent(new Event("input"));
    }

    function checkSlashCommandTrigger() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) {
            hideSlashMenu();
            return;
        }
        const range = selection.getRangeAt(0);
        if (!range.collapsed) {
            hideSlashMenu();
            return;
        }
        if (!referencesContent.contains(range.startContainer)) {
            hideSlashMenu();
            return;
        }

        let textNode = range.startContainer;
        let offset = range.startOffset;

        if (textNode.nodeType !== Node.TEXT_NODE) {
            if (textNode.childNodes.length > 0 && offset > 0) {
                textNode = textNode.childNodes[offset - 1];
                if (textNode && textNode.nodeType === Node.TEXT_NODE) {
                    offset = textNode.textContent.length;
                } else {
                    hideSlashMenu();
                    return;
                }
            } else {
                hideSlashMenu();
                return;
            }
        }

        const text = textNode.textContent || "";
        const textBeforeCursor = text.slice(0, offset);
        const slashIndex = textBeforeCursor.lastIndexOf('/');

        if (slashIndex === -1) {
            hideSlashMenu();
            return;
        }

        // Слэш должен быть в начале строки или после пробела
        if (slashIndex > 0 && !/\s/.test(textBeforeCursor[slashIndex - 1])) {
            hideSlashMenu();
            return;
        }

        const query = textBeforeCursor.slice(slashIndex + 1);
        if (/[\s\n]/.test(query) || query.length > 20) {
            hideSlashMenu();
            return;
        }

        showSlashMenu(range, query, textNode, slashIndex);
    }

    function checkMarkdownTriggers() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return false;
        const range = selection.getRangeAt(0);
        if (!range.collapsed) return false;

        let blockEl = range.startContainer;
        while (blockEl && blockEl.parentNode && blockEl.parentNode !== referencesContent) {
            blockEl = blockEl.parentNode;
        }
        if (!blockEl || blockEl === referencesContent) return false;

        if (blockEl.classList && (blockEl.classList.contains("references-todo-item") || blockEl.classList.contains("references-bullet-item") || blockEl.classList.contains("references-numbered-item"))) {
            return false;
        }

        const text = blockEl.textContent || "";
        if (text.startsWith("[] ") || text.startsWith("[ ] ")) {
            const after = text.replace(/^(\[\]|\[ \])\s*/, "");
            const newTodo = createTodoItem(after ? escapeHtml(after) : "");
            blockEl.parentNode.replaceChild(newTodo, blockEl);
            const textDiv = newTodo.querySelector(".references-todo-text");
            focusAtEndOfBlock(textDiv);
            hideSlashMenu();
            return true;
        }
        if (text.startsWith("- ") || text.startsWith("* ")) {
            const after = text.replace(/^[-*]\s*/, "");
            const newBullet = createBulletItem(after ? escapeHtml(after) : "");
            blockEl.parentNode.replaceChild(newBullet, blockEl);
            const textDiv = newBullet.querySelector(".references-bullet-text");
            focusAtEndOfBlock(textDiv);
            hideSlashMenu();
            return true;
        }
        if (/^1\.\s/.test(text)) {
            const after = text.replace(/^1\.\s*/, "");
            const newNum = createNumberedItem(1, after ? escapeHtml(after) : "");
            blockEl.parentNode.replaceChild(newNum, blockEl);
            const textDiv = newNum.querySelector(".references-numbered-text");
            focusAtEndOfBlock(textDiv);
            hideSlashMenu();
            return true;
        }
        return false;
    }

    // Слушатели событий для выпадающего слэш-меню
    if (slashMenuItemsEl) {
        slashMenuItemsEl.addEventListener("mousedown", (e) => {
            e.preventDefault();
        });

        slashMenuItemsEl.addEventListener("click", (e) => {
            const itemEl = e.target.closest(".slash-menu-item");
            if (!itemEl) return;
            const index = parseInt(itemEl.getAttribute("data-index"), 10);
            if (!isNaN(index) && filteredSlashCommands[index]) {
                activeSlashIndex = index;
                executeActiveSlashItem();
            }
        });

        slashMenuItemsEl.addEventListener("mousemove", (e) => {
            const itemEl = e.target.closest(".slash-menu-item");
            if (!itemEl) return;
            const index = parseInt(itemEl.getAttribute("data-index"), 10);
            if (!isNaN(index) && index !== activeSlashIndex) {
                activeSlashIndex = index;
                updateSlashActiveHighlight();
            }
        });
    }

    document.addEventListener("mousedown", (e) => {
        if (isSlashMenuOpen()) {
            if (!slashMenuEl.contains(e.target) && !referencesContent.contains(e.target)) {
                hideSlashMenu();
            }
        }
    });

    window.addEventListener("resize", () => hideSlashMenu(), { passive: true });
    const detailSidebarEl = document.getElementById("detailSidebar");
    if (detailSidebarEl) {
        detailSidebarEl.addEventListener("scroll", () => hideSlashMenu(), { passive: true });
    }
    const paneReferencesEl = document.getElementById("pane-references");
    if (paneReferencesEl) {
        paneReferencesEl.addEventListener("scroll", () => hideSlashMenu(), { passive: true });
    }

    if (referencesContent) {
        // Сохранение референсов при изменении
        referencesContent.addEventListener("input", (e) => {
            if (!selectedVideo) return;
            const handledMarkdown = checkMarkdownTriggers();
            if (!handledMarkdown) {
                checkSlashCommandTrigger();
            }
            normalizeEditorContent(referencesContent);
            selectedVideo.references = referencesContent.innerHTML;
            saveVideoData("references", selectedVideo.references);
        });

        referencesContent.addEventListener("keyup", (e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Backspace" || e.key === "Delete") {
                checkSlashCommandTrigger();
            }
        });

        // Замена дефисов на сепаратор при нажатии Enter, защита от удаления при Backspace и навигация ArrowUp/ArrowDown
        referencesContent.addEventListener("keydown", (e) => {
            if (isSlashMenuOpen()) {
                if (e.key === "ArrowDown") {
                    e.preventDefault();
                    selectNextSlashItem();
                    return;
                } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    selectPrevSlashItem();
                    return;
                } else if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    executeActiveSlashItem();
                    return;
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    hideSlashMenu();
                    return;
                }
            }

            const selection = window.getSelection();
            if (!selection.rangeCount) return;
            const range = selection.getRangeAt(0);

            if (range.startContainer === referencesContent) return;

            // Находим элемент строки — непосредственного потомка referencesContent
            let lineElement = range.startContainer;
            while (lineElement && lineElement.parentNode && lineElement.parentNode !== referencesContent) {
                lineElement = lineElement.parentNode;
            }

            if (!lineElement) return;

            if (e.key === "Enter") {
                // Проверяем, находимся ли мы внутри туду-листа, буллет-листа или нумерованного списка
                const textEl = getTextContainerAtSelection(range);
                if (textEl) {
                    const item = textEl.closest(".references-todo-item, .references-bullet-item, .references-numbered-item");
                    if (item) {
                        e.preventDefault();
                        const cleanText = textEl.textContent.replace(/\u200B/g, '').trim();
                        if (!cleanText || textEl.innerHTML === "<br>") {
                            // Пустой пункт: выходим из списка и превращаем в обычную редактируемую строку
                            const normalDiv = document.createElement("div");
                            normalDiv.innerHTML = "<br>";
                            item.parentNode.replaceChild(normalDiv, item);
                            focusOnBlock(normalDiv);
                        } else {
                            // Непустой пункт: переносим текст за курсором в новый элемент списка ниже
                            const textAfter = extractTextAfterCursor(range, textEl);
                            let newItem = null;
                            if (item.classList.contains("references-todo-item")) {
                                newItem = createTodoItem(textAfter);
                            } else if (item.classList.contains("references-bullet-item")) {
                                newItem = createBulletItem(textAfter);
                            } else if (item.classList.contains("references-numbered-item")) {
                                const currNum = parseInt(item.getAttribute("data-num") || "1", 10);
                                newItem = createNumberedItem(currNum + 1, textAfter);
                            }
                            if (newItem) {
                                item.parentNode.insertBefore(newItem, item.nextSibling);
                                const newTextDiv = newItem.querySelector(".references-todo-text, .references-bullet-text, .references-numbered-text");
                                if (newTextDiv) {
                                    focusOnBlock(newTextDiv);
                                }
                            }
                        }
                        referencesContent.dispatchEvent(new Event("input"));
                        return;
                    }
                }

                const blockText = lineElement.textContent || "";
                const cleanText = blockText.replace(/\u200B/g, '').trim();

                // Проверяем, состоит ли строка ровно из 2 или более знаков "-"
                if (/^--+$/.test(cleanText)) {
                    e.preventDefault();

                    // Создаем минималистичный сепаратор
                    const hr = document.createElement("hr");
                    hr.setAttribute("contenteditable", "false");
                    hr.className = "references-separator";

                    referencesContent.replaceChild(hr, lineElement);

                    // Обеспечиваем наличие редактируемых блоков вокруг сепаратора
                    ensureEditableSiblings(hr, referencesContent);

                    // Переносим курсор в новый блок после сепаратора
                    if (hr.nextSibling) {
                        focusOnBlock(hr.nextSibling);
                    }

                    // Инициируем сохранение изменений
                    referencesContent.dispatchEvent(new Event("input"));
                }
            } else if (e.key === "Backspace") {
                const selection = window.getSelection();
                if (selection.rangeCount > 0) {
                    const range = selection.getRangeAt(0);

                    // Проверяем удаление в начале туду/буллета/нумерованного списка
                    if (range.collapsed) {
                        const textEl = getTextContainerAtSelection(range);
                        if (textEl && isCursorAtStartOf(range, textEl)) {
                            const item = textEl.closest(".references-todo-item, .references-bullet-item, .references-numbered-item");
                            if (item) {
                                e.preventDefault();
                                const cleanText = textEl.textContent.replace(/\u200B/g, '').trim();
                                const normalDiv = document.createElement("div");
                                if (!cleanText || textEl.innerHTML === "<br>") {
                                    normalDiv.innerHTML = "<br>";
                                } else {
                                    normalDiv.innerHTML = textEl.innerHTML;
                                }
                                item.parentNode.replaceChild(normalDiv, item);
                                focusOnBlock(normalDiv);
                                referencesContent.dispatchEvent(new Event("input"));
                                return;
                            }
                        }
                    }

                    // Проверяем, стоит ли курсор в самом начале строки (offset === 0)
                    if (range.startOffset === 0) {
                        const prev = lineElement.previousSibling;
                        // Если предыдущий элемент — плашка видео
                        if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.classList.contains("yt-link-card")) {
                            e.preventDefault();

                            const blockText = lineElement.textContent || "";
                            const cleanText = blockText.replace(/\u200B/g, '').trim();

                            // Если строка пустая, удаляем её и переносим курсор выше плашки
                            if (cleanText === "") {
                                let target = prev.previousSibling;
                                while (target && target.nodeType === Node.ELEMENT_NODE && target.getAttribute("contenteditable") === "false") {
                                    target = target.previousSibling;
                                }

                                lineElement.parentNode.removeChild(lineElement);

                                if (target) {
                                    focusAtEndOfBlock(target);
                                }

                                referencesContent.dispatchEvent(new Event("input"));
                            } else {
                                // Если строка не пустая, просто переносим фокус перед видео
                                let target = prev.previousSibling;
                                while (target && target.nodeType === Node.ELEMENT_NODE && target.getAttribute("contenteditable") === "false") {
                                    target = target.previousSibling;
                                }
                                if (target) {
                                    focusAtEndOfBlock(target);
                                }
                            }
                        } else if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.classList.contains("references-separator")) {
                            // Для сепараторов сохраняем стандартное удаление и поведение переноса
                            const blockText = lineElement.textContent || "";
                            const cleanText = blockText.replace(/\u200B/g, '').trim();

                            if (cleanText === "") {
                                e.preventDefault();
                                let target = prev.previousSibling;
                                while (target && target.nodeType === Node.ELEMENT_NODE && target.getAttribute("contenteditable") === "false") {
                                    target = target.previousSibling;
                                }

                                lineElement.parentNode.removeChild(lineElement);

                                if (target) {
                                    focusAtEndOfBlock(target);
                                }

                                referencesContent.dispatchEvent(new Event("input"));
                            }
                        }
                    }
                }
            } else if (e.key === "ArrowDown") {
                let next = lineElement.nextSibling;
                // Если следующий элемент — нередактируемый блок (или последовательность блоков)
                if (next && next.nodeType === Node.ELEMENT_NODE && next.getAttribute("contenteditable") === "false") {
                    e.preventDefault();

                    // Ищем первый редактируемый блок после нередактируемых элементов
                    let target = next;
                    while (target && target.nodeType === Node.ELEMENT_NODE && target.getAttribute("contenteditable") === "false") {
                        target = target.nextSibling;
                    }

                    if (!target) {
                        // Если в конце ничего нет, создаем пустую редактируемую строку
                        target = document.createElement("div");
                        target.innerHTML = "<br>";
                        referencesContent.appendChild(target);
                    }

                    focusOnBlock(target);
                }
            } else if (e.key === "ArrowUp") {
                let prev = lineElement.previousSibling;
                // Если предыдущий элемент — нередактируемый блок (или последовательность блоков)
                if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.getAttribute("contenteditable") === "false") {
                    e.preventDefault();

                    // Ищем первый редактируемый блок перед нередактируемыми элементами
                    let target = prev;
                    while (target && target.nodeType === Node.ELEMENT_NODE && target.getAttribute("contenteditable") === "false") {
                        target = target.previousSibling;
                    }

                    if (!target) {
                        // Если в начале ничего нет, создаем пустую редактируемую строку
                        target = document.createElement("div");
                        target.innerHTML = "<br>";
                        referencesContent.insertBefore(target, prev);
                    }

                    focusAtEndOfBlock(target);
                }
            }
        });

        // Просмотр картинок в полный размер (лайтбокс) при клике, а также переход по ссылкам и переключение чекбоксов
        referencesContent.addEventListener("click", (e) => {
            // Клик по чекбоксу туду-листа
            const todoCheck = e.target.closest(".references-todo-checkbox");
            if (todoCheck) {
                e.preventDefault();
                e.stopPropagation();
                const todoItem = todoCheck.closest(".references-todo-item");
                if (todoItem) {
                    const isCompleted = todoItem.classList.toggle("completed");
                    todoItem.setAttribute("data-checked", isCompleted ? "true" : "false");
                    if (selectedVideo) {
                        selectedVideo.references = referencesContent.innerHTML;
                        saveVideoData("references", selectedVideo.references);
                    }
                }
                return;
            }

            // Клик по строке туду/буллета вне самого текста
            const listItem = e.target.closest(".references-todo-item, .references-bullet-item, .references-numbered-item");
            if (listItem && !e.target.closest(".references-todo-text, .references-bullet-text, .references-numbered-text, .references-todo-checkbox")) {
                const textDiv = listItem.querySelector(".references-todo-text, .references-bullet-text, .references-numbered-text");
                if (textDiv) {
                    focusAtEndOfBlock(textDiv);
                }
            }

            const deleteBtn = e.target.closest(".yt-link-card-delete");
            if (deleteBtn) {
                e.preventDefault();
                e.stopPropagation();
                const card = deleteBtn.closest(".yt-link-card");
                if (card) {
                    cardToDelete = card;
                    const videoTitle = card.querySelector(".yt-link-card-title")?.textContent || "видео";
                    document.getElementById("confirmDeleteLinkTitle").innerText = "Удалить ссылку?";
                    document.getElementById("confirmDeleteLinkDesc").innerHTML = `Вы действительно хотите удалить ссылку на видео <strong style="color: var(--ch-text-dark);">${escapeHtml(videoTitle)}</strong> из описания?`;
                    if (confirmDeleteLinkModal) {
                        confirmDeleteLinkModal.style.display = "flex";
                    }
                }
                return;
            }

            const cardLink = e.target.closest(".yt-link-card");
            if (cardLink) {
                e.preventDefault();
                window.open(cardLink.href, "_blank");
                return;
            }

            if (e.target.tagName === "IMG") {
                openImageLightbox(e.target.src);
            } else if (e.target.tagName === "A") {
                e.preventDefault();
                window.open(e.target.href, "_blank");
            }
        });

        // Обработка вставки из буфера обмена (картинки + ссылки)
        referencesContent.addEventListener("paste", async (e) => {
            e.preventDefault();
            const clipboardData = e.clipboardData || window.clipboardData;

            // 1. Проверяем файлы (изображения)
            if (clipboardData.files && clipboardData.files.length > 0) {
                for (let i = 0; i < clipboardData.files.length; i++) {
                    const file = clipboardData.files[i];
                    if (file.type.startsWith("image/")) {
                        // Показываем индикатор загрузки
                        const loadingImgId = "loading_" + Date.now();
                        const placeholderImg = `<img id="${loadingImgId}" src="https://i.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3h0Y3J1bW05ZWp2MnJrMGgydTh1czZrcTVqN2g3Y3pxbmZkZGs1byZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/3oEjI6SIIHBdRxXI40/giphy.gif" style="width: 50px; height: 50px; display: block;" alt="Загрузка...">`;
                        document.execCommand("insertHTML", false, placeholderImg);

                        const reader = new FileReader();
                        reader.onload = async (evt) => {
                            try {
                                const uploadedUrl = await uploadToImgBB(evt.target.result);
                                const loadingEl = document.getElementById(loadingImgId);
                                if (loadingEl) {
                                    loadingEl.src = uploadedUrl;
                                    loadingEl.removeAttribute("id");
                                    loadingEl.style.width = "";
                                    loadingEl.style.height = "";
                                }
                                selectedVideo.references = referencesContent.innerHTML;
                                saveVideoData("references", selectedVideo.references);
                            } catch (err) {
                                console.error("Ошибка загрузки картинки референса:", err);
                                const loadingEl = document.getElementById(loadingImgId);
                                if (loadingEl) loadingEl.remove();
                                alert("Не удалось загрузить изображение референса.");
                            }
                        };
                        reader.readAsDataURL(file);
                    }
                }
                return;
            }

            // 2. Обрабатываем текст и автолинкуем
            const text = clipboardData.getData("text/plain") || "";
            const trimmedText = text.trim();
            const isSingleUrl = /^https?:\/\/[^\s]+$/.test(trimmedText);
            const youtubeId = isSingleUrl ? parseYouTubeId(trimmedText) : null;

            if (youtubeId) {
                const tempId = "yt-card-loading-" + Date.now();
                const loadingHtml = `<span id="${tempId}" class="yt-card-loading-placeholder" style="color: var(--ch-text-gray); font-style: italic;">Загрузка превью видео...</span>`;
                document.execCommand("insertHTML", false, loadingHtml);

                const originalUrl = trimmedText;

                getYouTubeCardData(youtubeId).then(data => {
                    const placeholder = document.getElementById(tempId);
                    if (placeholder) {
                        const card = document.createElement("a");
                        card.href = originalUrl;
                        card.target = "_blank";
                        card.contentEditable = "false";
                        card.className = "yt-link-card";

                        card.innerHTML = `
                            <img class="yt-link-card-thumbnail" src="${data.thumbnail}" alt="Thumbnail">
                            <div class="yt-link-card-info">
                                <div class="yt-link-card-title">${escapeHtml(data.title)}</div>
                                <div class="yt-link-card-url">${escapeHtml(originalUrl)}</div>
                            </div>
                        `;

                        // Находим элемент строки — непосредственного потомка referencesContent
                        let lineElement = placeholder;
                        while (lineElement && lineElement.parentNode && lineElement.parentNode !== referencesContent) {
                            lineElement = lineElement.parentNode;
                        }

                        const lineText = lineElement ? lineElement.textContent.replace(/\u200B/g, '').trim() : "";
                        const placeholderText = placeholder.textContent.replace(/\u200B/g, '').trim();

                        if (lineElement && lineText === placeholderText) {
                            // Если плейсхолдер — единственное содержимое строки, заменяем всю строку
                            referencesContent.replaceChild(card, lineElement);
                        } else {
                            // Иначе заменяем только плейсхолдер
                            placeholder.parentNode.replaceChild(card, placeholder);
                        }

                        // Обеспечиваем наличие редактируемых блоков вокруг плашки
                        ensureEditableSiblings(card, referencesContent);

                        // Переносим фокус на блок после плашки
                        if (card.nextSibling) {
                            focusOnBlock(card.nextSibling);
                        }

                        // Сохраняем изменения
                        selectedVideo.references = referencesContent.innerHTML;
                        saveVideoData("references", selectedVideo.references);
                    }
                });
                return;
            }

            if (text) {
                const urlRegex = /(https?:\/\/[^\s]+)/g;
                let htmlText = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

                if (urlRegex.test(text)) {
                    htmlText = htmlText.replace(urlRegex, (url) => {
                        return `<a href="${url}" target="_blank">${url}</a>`;
                    });
                }

                document.execCommand("insertHTML", false, htmlText);
                selectedVideo.references = referencesContent.innerHTML;
                saveVideoData("references", selectedVideo.references);
            }
        });
    }



    // Сохранение ссылки на Видео в настройках
    if (settingVideoLink) {
        settingVideoLink.addEventListener("input", (e) => {
            if (!selectedVideo) return;
            const newLink = e.target.value;
            selectedVideo.videoLink = newLink;
            saveVideoData("videoLink", newLink);
            updateNotionButtonState();
        });
    }

    const settingVideoChannel = document.getElementById("settingVideoChannel");
    if (settingVideoChannel) {
        settingVideoChannel.addEventListener("change", (e) => {
            if (!selectedVideo) return;
            const newChannelId = e.target.value || "";
            selectedVideo.channelId = newChannelId;
            saveVideoData("channelId", newChannelId);
            renderVideosList();
            updateStatsCounters();
        });
    }

    // Логика изменения обложки видео (вызов модального окна)
    const btnChangeThumbnail = document.getElementById("btnChangeThumbnail");
    if (btnChangeThumbnail) {
        btnChangeThumbnail.addEventListener("click", (e) => {
            e.stopPropagation();
            openThumbnailModal();
        });
    }

    // Маршрутизация по хэшу и навигация удалены, так как всё перенесено на одну страницу

    // Слушатель кнопки очистки корзины
    const btnEmptyTrash = document.getElementById("btnEmptyTrash");
    if (btnEmptyTrash) {
        btnEmptyTrash.addEventListener("click", () => {
            const deletedVideos = videos.filter(v => v.deleted);
            if (deletedVideos.length === 0) return;

            isDeletePermanentMode = true;
            activeMenuVideoId = "all_trash";

            confirmDeleteVideoTitle.textContent = "Корзина";
            const modalDesc = document.querySelector("#confirmDeleteVideoModal .confirm-modal-desc");
            if (modalDesc) {
                modalDesc.innerHTML = `Все видео в корзине будут удалены безвозвратно. Это действие нельзя отменить.`;
            }
            confirmDeleteVideoModal.style.display = "flex";
        });
    }

    // Скрытие дропдауна тегов при клике вне его
    document.addEventListener("click", (e) => {
        const dropdown = document.querySelector(".tag-dropdown");
        const btnAddTag = document.getElementById("btnAddTag");
        if (dropdown && !dropdown.contains(e.target) && (!btnAddTag || !btnAddTag.contains(e.target))) {
            dropdown.style.display = "none";
        }
    });

    // Перемещаем меню действий видео в .main-content для корректного скролла
    const mainContentEl = document.querySelector(".main-content");
    const videoActionsDropdownEl = document.getElementById("videoActionsDropdown");
    if (mainContentEl && videoActionsDropdownEl) {
        mainContentEl.appendChild(videoActionsDropdownEl);
    }

    // Инициализация ресайзера правого сайдбара
    initDetailSidebarResizer();

    // Инициализация тултипов
    if (typeof initTooltips === "function") {
        initTooltips();
    }

    // Инициализация Drag and Drop
    initDragAndDrop();
    initTouchDragAndDrop();

    // Клавиатурная навигация по списку видео стрелочками (вверх/вниз, для сетки также влево/вправо)
    let activeNavigationPanel = 'list'; // 'list' или 'sidebar'

    document.addEventListener('click', (e) => {
        if (e.target.closest('#detailSidebar')) {
            activeNavigationPanel = 'sidebar';
        } else {
            activeNavigationPanel = 'list';
        }
    });

    document.addEventListener('keydown', (e) => {
        // Пропускаем, если фокус на редактируемых текстовых полях/элементах
        const activeEl = document.activeElement;
        if (activeEl && (
            activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.tagName === 'SELECT' ||
            activeEl.isContentEditable ||
            activeEl.closest('[contenteditable="true"]')
        )) {
            return;
        }

        // Пропускаем, если открыто какое-либо модальное окно или dropdown меню опций
        const isModalOpen = Array.from(document.querySelectorAll('.confirm-modal-overlay, .settings-modal-overlay'))
            .some(modal => modal.style.display !== 'none');
        if (isModalOpen) return;

        const actionsDropdown = document.getElementById("videoActionsDropdown");
        if (actionsDropdown && actionsDropdown.style.display !== "none") return;

        const sortDropdown = document.getElementById("sortDropdown");
        const periodDropdown = document.getElementById("periodDropdown");
        if (sortDropdown && sortDropdown.style.display === "flex") return;
        if (periodDropdown && periodDropdown.style.display === "flex") return;

        const isArrowUp = e.key === 'ArrowUp';
        const isArrowDown = e.key === 'ArrowDown';
        const isArrowLeft = e.key === 'ArrowLeft';
        const isArrowRight = e.key === 'ArrowRight';

        if (!isArrowUp && !isArrowDown && !isArrowLeft && !isArrowRight) {
            return;
        }

        // Работает только если активная панель - это список видео слева
        if (activeNavigationPanel !== 'list') {
            return;
        }

        const container = document.getElementById("videosListContainer");
        if (!container) return;

        const cards = Array.from(container.querySelectorAll('.video-card'));
        if (cards.length === 0) return;

        // Блокируем стандартную прокрутку страницы от стрелок
        e.preventDefault();

        let currentIndex = cards.findIndex(card => card.classList.contains('active'));
        let nextCard = null;

        if (currentViewMode === 'grid') {
            if (isArrowRight) {
                const nextIndex = currentIndex === -1 ? 0 : Math.min(currentIndex + 1, cards.length - 1);
                nextCard = cards[nextIndex];
            } else if (isArrowLeft) {
                const prevIndex = currentIndex === -1 ? 0 : Math.max(currentIndex - 1, 0);
                nextCard = cards[prevIndex];
            } else if (isArrowDown || isArrowUp) {
                if (currentIndex === -1) {
                    nextCard = cards[0];
                } else {
                    const activeCard = cards[currentIndex];
                    const activeRect = activeCard.getBoundingClientRect();
                    const activeCenterX = activeRect.left + activeRect.width / 2;

                    if (isArrowDown) {
                        const candidates = cards.filter(card => {
                            const rect = card.getBoundingClientRect();
                            return rect.top >= activeRect.bottom - 10;
                        });
                        if (candidates.length > 0) {
                            const minTop = Math.min(...candidates.map(c => c.getBoundingClientRect().top));
                            const rowCandidates = candidates.filter(c => Math.abs(c.getBoundingClientRect().top - minTop) < 15);
                            let bestCard = rowCandidates[0];
                            let minDiffX = Math.abs((bestCard.getBoundingClientRect().left + bestCard.getBoundingClientRect().width / 2) - activeCenterX);
                            for (const c of rowCandidates) {
                                const cRect = c.getBoundingClientRect();
                                const cCenterX = cRect.left + cRect.width / 2;
                                const diffX = Math.abs(cCenterX - activeCenterX);
                                if (diffX < minDiffX) {
                                    minDiffX = diffX;
                                    bestCard = c;
                                }
                            }
                            nextCard = bestCard;
                        }
                    } else if (isArrowUp) {
                        const candidates = cards.filter(card => {
                            const rect = card.getBoundingClientRect();
                            return rect.bottom <= activeRect.top + 10;
                        });
                        if (candidates.length > 0) {
                            const maxBottom = Math.max(...candidates.map(c => c.getBoundingClientRect().bottom));
                            const rowCandidates = candidates.filter(c => Math.abs(c.getBoundingClientRect().bottom - maxBottom) < 15);
                            let bestCard = rowCandidates[0];
                            let minDiffX = Math.abs((bestCard.getBoundingClientRect().left + bestCard.getBoundingClientRect().width / 2) - activeCenterX);
                            for (const c of rowCandidates) {
                                const cRect = c.getBoundingClientRect();
                                const cCenterX = cRect.left + cRect.width / 2;
                                const diffX = Math.abs(cCenterX - activeCenterX);
                                if (diffX < minDiffX) {
                                    minDiffX = diffX;
                                    bestCard = c;
                                }
                            }
                            nextCard = bestCard;
                        }
                    }
                }
            }
        } else {
            // Обычный список (list view) - переходим по вертикали
            if (isArrowDown) {
                const nextIndex = currentIndex === -1 ? 0 : Math.min(currentIndex + 1, cards.length - 1);
                nextCard = cards[nextIndex];
            } else if (isArrowUp) {
                const prevIndex = currentIndex === -1 ? 0 : Math.max(currentIndex - 1, 0);
                nextCard = cards[prevIndex];
            }
        }

        if (nextCard) {
            const nextId = nextCard.dataset.id;
            selectVideoItem(nextId);
            nextCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    });
});

function getHashForState(filter = currentFilter, channelId = currentChannelId) {
    const validFilters = ["idea", "in_progress", "editing", "published", "trash"];
    const f = validFilters.includes(filter) ? filter : "idea";
    if (channelId) {
        return `${f}?channel=${channelId}`;
    }
    return f;
}

function updateHashRoute(filter = currentFilter, channelId = currentChannelId) {
    const targetHash = getHashForState(filter, channelId);
    if (window.location.hash.replace("#", "") !== targetHash) {
        window.location.hash = targetHash;
    }
}

function handleHashRoute() {
    const rawHash = decodeURIComponent(window.location.hash.replace("#", "").trim());

    // Проверяем роут отдельной страницы канала: #channel/ch_123 или #channel_123 или #channel-123
    if (rawHash.startsWith("channel/") || rawHash.startsWith("channel_") || rawHash.startsWith("channel-")) {
        const chId = rawHash.replace(/^channel[\/_ -]/, "");
        if (chId && !chId.includes("/")) {
            openChannelWhiteboardModal(chId);
            return;
        }
    }

    // Если была открыта страница канала, но hash изменился на фильтр (например, пользователь нажал назад в браузере)
    closeChannelPage(false);

    const validFilters = ["idea", "in_progress", "editing", "published", "trash"];
    let detectedFilter = null;
    let detectedChannelId = null;

    // Вариант А: Query параметры (? или &), например: #idea?channel=ch_123 или #idea?ch=ch_123
    if (rawHash.includes("?") || rawHash.includes("&")) {
        const parts = rawHash.split(/[\?\&]/);
        const routePart = parts[0];
        if (validFilters.includes(routePart)) {
            detectedFilter = routePart;
        }
        for (let i = 1; i < parts.length; i++) {
            const [paramKey, paramVal] = parts[i].split("=");
            if ((paramKey === "channel" || paramKey === "ch" || paramKey === "channelId") && paramVal) {
                detectedChannelId = paramVal;
            }
        }
    }

    // Вариант Б: Разделение слэшем (/), например: #idea/ch_123 или #ch_123/idea или #idea/channel/ch_123
    if (!detectedFilter && rawHash.includes("/")) {
        const segments = rawHash.split("/").filter(Boolean);
        for (const seg of segments) {
            if (validFilters.includes(seg)) {
                detectedFilter = seg;
            } else if (seg.startsWith("channel=") || seg.startsWith("ch=")) {
                detectedChannelId = seg.split("=")[1];
            } else if (seg !== "channel") {
                detectedChannelId = seg;
            }
        }
    }

    // Вариант В: Простой хэш (#idea)
    if (!detectedFilter) {
        if (validFilters.includes(rawHash)) {
            detectedFilter = rawHash;
        }
    }

    if (detectedFilter) {
        currentFilter = detectedFilter;
    } else {
        currentFilter = "idea";
    }

    if (detectedChannelId) {
        currentChannelId = detectedChannelId;
        localStorage.setItem("creatorhub_current_channel_id", currentChannelId);
    }

    currentMenuRoute = (currentFilter === "trash" ? "trash" : "videos");

    // Update button states
    filterButtons.forEach(btn => {
        if (btn.dataset.filter === currentFilter) {
            btn.classList.add("active");
        } else {
            btn.classList.remove("active");
        }
    });
    requestAnimationFrame(() => updateFiltersTabsIndicator());

    // Update channel switcher UI state
    renderChannelSwitcher();

    // Восстанавливаем сохраненный вид (список/сетка) для текущей вкладки
    const savedTabMode = localStorage.getItem(`creatorhub_view_mode_${currentFilter}`) || localStorage.getItem("creatorhub_view_mode") || "list";
    currentViewMode = savedTabMode;

    loadSortForCurrentFilter();
    loadFiltersForCurrentFilter();
    loadGroupForCurrentFilter();
    updateViewForRoute();

    // Синхронизируем хэш браузера до канонического вида, если в ссылке не хватало ID канала
    const expectedHash = getHashForState(currentFilter, currentChannelId);
    if (window.location.hash.replace("#", "") !== expectedHash) {
        history.replaceState(null, "", "#" + expectedHash);
    }
}

// Функция обновления интерфейса в зависимости от текущего фильтра
function updateViewForRoute() {
    const trashNoticeBanner = document.getElementById("trashNoticeBanner");
    const sectionTitle = document.querySelector(".videos-section h2");
    const mainContent = document.querySelector(".main-content");
    const detailSidebarResizer = document.getElementById("detailSidebarResizer");
    const detailSidebar = document.getElementById("detailSidebar");

    if (mainContent) mainContent.style.display = "flex";
    if (detailSidebarResizer) {
        detailSidebarResizer.style.display = window.innerWidth <= 900 ? "none" : "block";
    }
    if (detailSidebar) {
        detailSidebar.style.display = window.innerWidth <= 900 ? "none" : "flex";
    }

    if (currentFilter === "trash") {
        if (trashNoticeBanner) trashNoticeBanner.style.display = "flex";
        if (sectionTitle) {
            sectionTitle.innerHTML = `Корзина`;
        }
    } else {
        if (trashNoticeBanner) trashNoticeBanner.style.display = "none";
        if (sectionTitle) {
            sectionTitle.innerHTML = `Мои видео <button class="btn-add-video" title="Добавить видео">+</button>`;
            const btnAddVideo = sectionTitle.querySelector(".btn-add-video");
            if (btnAddVideo) {
                btnAddVideo.addEventListener("click", (e) => {
                    e.stopPropagation();
                    addVideo();
                });
            }
        }
    }
    renderVideosList();

    // Выбираем первое подходящее видео по умолчанию
    const filtered = getFilteredVideos();
    if (filtered.length > 0) {
        if (selectedVideo && filtered.some(v => v.id === selectedVideo.id)) {
            selectVideoItem(selectedVideo.id);
        } else {
            selectedVideo = null;
            clearDetailSidebar();
        }
    } else {
        selectedVideo = null;
        clearDetailSidebar();
    }
}

// Функция обновления счетчиков статистики
// Вспомогательная функция для склонения дней
function getDaysWord(days) {
    const lastDigit = days % 10;
    const lastTwoDigits = days % 100;
    if (lastTwoDigits >= 11 && lastTwoDigits <= 19) {
        return "дней";
    }
    if (lastDigit === 1) {
        return "день";
    }
    if (lastDigit >= 2 && lastDigit <= 4) {
        return "дня";
    }
    return "дней";
}

function updateStatsCounters() {
    let activeVideos = videos.filter(v => !v.deleted);
    if (channels && channels.length > 0 && currentChannelId) {
        if (currentChannelId === "no_channel") {
            activeVideos = activeVideos.filter(v => !v.channelId || !channels.some(ch => ch.id === v.channelId));
        } else {
            activeVideos = activeVideos.filter(v => v.channelId === currentChannelId);
        }
    }

    // Обновление информационной плашки о последнем опубликованном видео
    const lastVideoBanner = document.getElementById("lastVideoBanner");
    const lastVideoBannerText = document.getElementById("lastVideoBannerText");
    if (lastVideoBanner && lastVideoBannerText) {
        const publishedVideos = activeVideos.filter(v => v.status === "published" && v.publishDate);
        if (publishedVideos.length > 0) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            let latestPastDate = null;
            let latestPastVideos = [];
            let nextFutureDate = null;
            let nextFutureVideos = [];

            publishedVideos.forEach(v => {
                const d = new Date(v.publishDate);
                if (!isNaN(d.getTime())) {
                    d.setHours(0, 0, 0, 0);
                    if (d <= today) {
                        if (!latestPastDate || d > latestPastDate) {
                            latestPastDate = d;
                            latestPastVideos = [v];
                        } else if (d.getTime() === latestPastDate.getTime()) {
                            latestPastVideos.push(v);
                        }
                    } else {
                        if (!nextFutureDate || d < nextFutureDate) {
                            nextFutureDate = d;
                            nextFutureVideos = [v];
                        } else if (d.getTime() === nextFutureDate.getTime()) {
                            nextFutureVideos.push(v);
                        }
                    }
                }
            });

            const isVideoShorts = (v) => !!(
                v && (
                    v.isShorts ||
                    v.type === "shorts" ||
                    v.format === "shorts" ||
                    (typeof v.title === "string" && v.title.trim().startsWith("*")) ||
                    (typeof v.youtubeUrl === "string" && v.youtubeUrl.includes("/shorts/"))
                )
            );

            const parts = [];
            if (latestPastDate) {
                const latestIsShorts = latestPastVideos.length > 0 && latestPastVideos.every(isVideoShorts);
                const shortsSuffix = latestIsShorts ? " (Shorts)" : "";
                const diffDays = Math.max(0, Math.round((today - latestPastDate) / (1000 * 60 * 60 * 24)));
                if (diffDays === 0) {
                    parts.push(`Последнее видео опубликовано сегодня${shortsSuffix}`);
                } else {
                    const daysWord = getDaysWord(diffDays);
                    parts.push(`С последнего опубликованного видео прошло ${diffDays} ${daysWord}${shortsSuffix}`);
                }
            }

            if (nextFutureDate) {
                const nextIsShorts = nextFutureVideos.length > 0 && nextFutureVideos.every(isVideoShorts);
                const nextShortsSuffix = nextIsShorts ? " (Shorts)" : "";
                const daysUntil = Math.max(1, Math.round((nextFutureDate - today) / (1000 * 60 * 60 * 24)));
                if (daysUntil === 1) {
                    parts.push(`Новое видео будет опубликовано завтра${nextShortsSuffix}`);
                } else if (daysUntil === 2) {
                    parts.push(`Новое видео будет опубликовано послезавтра${nextShortsSuffix}`);
                } else {
                    parts.push(`Новое видео будет опубликовано через ${daysUntil} ${getDaysWord(daysUntil)}${nextShortsSuffix}`);
                }
            }

            if (parts.length > 0) {
                lastVideoBannerText.textContent = parts.join(" · ");
                lastVideoBanner.style.display = "flex";
            } else {
                lastVideoBanner.style.display = "none";
            }
        } else {
            lastVideoBanner.style.display = "none";
        }
    }

    const countIdeas = activeVideos.filter(v => v.status === "idea").length;
    const countInProgress = activeVideos.filter(v => v.status === "in_progress").length;
    // Динамически добавляем прошлые годы (например, 2026) в выпадающий список периодов, если за них есть видео
    const periodDropdownEl = document.getElementById("periodDropdown");
    const periodOptYtd = document.getElementById("periodOptYtd");
    if (periodDropdownEl && periodOptYtd) {
        const currentYear = new Date().getFullYear();
        const pastYearsSet = new Set();
        activeVideos.forEach(v => {
            const tsList = [];
            if (v.publishDate) tsList.push(new Date(v.publishDate).getTime());
            if (v.createdTime) tsList.push(v.createdTime);
            if (v.createdAt) {
                tsList.push((v.createdAt.toDate && typeof v.createdAt.toDate === "function")
                    ? v.createdAt.toDate().getTime()
                    : new Date(v.createdAt).getTime());
            }
            tsList.forEach(ts => {
                if (ts && !isNaN(ts)) {
                    const y = new Date(ts).getFullYear();
                    if (y < currentYear && y >= 2000) pastYearsSet.add(y);
                }
            });
        });
        const pastYears = Array.from(pastYearsSet).sort((a, b) => b - a);
        const existingKey = Array.from(periodDropdownEl.querySelectorAll(".period-year-item")).map(el => el.dataset.days).join(",");
        const nextKey = pastYears.map(y => `year:${y}`).join(",");
        if (existingKey !== nextKey) {
            periodDropdownEl.querySelectorAll(".period-year-item").forEach(el => el.remove());
            let anchor = periodOptYtd;
            pastYears.forEach(y => {
                const btn = document.createElement("button");
                btn.className = "period-dropdown-item period-year-item";
                btn.dataset.days = `year:${y}`;
                btn.textContent = String(y);
                anchor.insertAdjacentElement("afterend", btn);
                anchor = btn;
            });
            if (typeof window.syncSelectedPeriodUI === "function") {
                window.syncSelectedPeriodUI();
            }
        }
    }

    const isSelectedYear = (typeof statsPeriodDays === "string" && statsPeriodDays.startsWith("year:"));
    const selectedYearNum = isSelectedYear ? parseInt(statsPeriodDays.slice(5), 10) : null;
    const selectedYearStart = isSelectedYear ? new Date(selectedYearNum, 0, 1).getTime() : 0;
    const selectedYearEnd = isSelectedYear ? new Date(selectedYearNum + 1, 0, 1).getTime() : 0;

    const countEditing = activeVideos.filter(v => v.status === "editing").length;
    const countPublished = activeVideos.filter(v => {
        if (!v.publishDate) return false;
        const targetTimestamp = new Date(v.publishDate).getTime();
        if (isNaN(targetTimestamp)) return false;
        const now = Date.now();
        if (statsPeriodDays === "all") {
            return targetTimestamp <= now;
        } else if (statsPeriodDays === "ytd") {
            const startOfYear = new Date(new Date().getFullYear(), 0, 1).getTime();
            return targetTimestamp >= startOfYear && targetTimestamp <= now;
        } else if (isSelectedYear) {
            return targetTimestamp >= selectedYearStart && targetTimestamp < selectedYearEnd;
        } else {
            const periodMs = statsPeriodDays * 24 * 60 * 60 * 1000;
            return (now - targetTimestamp <= periodMs) && targetTimestamp <= now;
        }
    }).length;

    // Динамический подсчет изменений на основе периода
    const now = Date.now();
    const calculateChange = (status) => {
        let count = 0;
        activeVideos.forEach(v => {
            if (v.status !== status) return;
            let targetTimestamp = null;
            if (status === "published") {
                if (v.publishDate) {
                    targetTimestamp = new Date(v.publishDate).getTime();
                } else {
                    targetTimestamp = null;
                }
            } else {
                if (v.createdTime) {
                    targetTimestamp = v.createdTime;
                } else if (v.createdAt) {
                    if (v.createdAt.toDate && typeof v.createdAt.toDate === "function") {
                        targetTimestamp = v.createdAt.toDate().getTime();
                    } else {
                        targetTimestamp = new Date(v.createdAt).getTime();
                    }
                }
            }
            if (targetTimestamp) {
                if (statsPeriodDays === "all") {
                    if (targetTimestamp <= now) {
                        count++;
                    }
                } else if (statsPeriodDays === "ytd") {
                    const startOfYear = new Date(new Date().getFullYear(), 0, 1).getTime();
                    if (targetTimestamp >= startOfYear && targetTimestamp <= now) {
                        count++;
                    }
                } else if (isSelectedYear) {
                    if (targetTimestamp >= selectedYearStart && targetTimestamp < selectedYearEnd) {
                        count++;
                    }
                } else {
                    const periodMs = statsPeriodDays * 24 * 60 * 60 * 1000;
                    if (now - targetTimestamp <= periodMs && targetTimestamp <= now) {
                        count++;
                    }
                }
            }
        });
        return count;
    };

    const ideasChange = calculateChange("idea");
    const inProgressChange = calculateChange("in_progress");
    const editingChange = calculateChange("editing");
    const publishedChange = calculateChange("published");

    const ideasCard = document.querySelector(".stat-card.ideas .number");
    const workCard = document.querySelector(".stat-card.work .number");
    const editCard = document.querySelector(".stat-card.edit .number");
    const publishedCard = document.querySelector(".stat-card.published .number");

    if (ideasCard) ideasCard.textContent = `+${ideasChange}`;
    if (workCard) workCard.textContent = `+${inProgressChange}`;
    if (editCard) editCard.textContent = `+${editingChange}`;
    if (publishedCard) publishedCard.textContent = `+${publishedChange}`;

    const formatChangeText = () => {
        if (statsPeriodDays === "all") {
            return "за все время";
        } else if (statsPeriodDays === "ytd") {
            return `с 1 янв. ${new Date().getFullYear()}`;
        } else if (isSelectedYear) {
            return `за ${selectedYearNum} год`;
        } else if (statsPeriodDays === 7) {
            return "за неделю";
        } else {
            return `за последние ${statsPeriodDays} дней`;
        }
    };

    const ideasChangeEl = document.querySelector(".stat-card.ideas .change");
    const workChangeEl = document.querySelector(".stat-card.work .change");
    const editChangeEl = document.querySelector(".stat-card.edit .change");
    const publishedChangeEl = document.querySelector(".stat-card.published .change");

    if (ideasChangeEl) ideasChangeEl.textContent = formatChangeText();
    if (workChangeEl) workChangeEl.textContent = formatChangeText();
    if (editChangeEl) editChangeEl.textContent = formatChangeText();
    if (publishedChangeEl) publishedChangeEl.textContent = formatChangeText();
}

// Функция рендеринга списка
function renderVideosList() {
    videosListContainer.innerHTML = "";

    // Сортируем видео по выбранному критерию
    if (currentSort === "manual") {
        videos.sort((a, b) => {
            const orderA = a.order !== undefined ? a.order : 0;
            const orderB = b.order !== undefined ? b.order : 0;
            if (orderA !== orderB) return orderA - orderB;
            return String(a.id).localeCompare(String(b.id));
        });
    } else if (currentSort === "pubDateNew") {
        videos.sort((a, b) => {
            const pA = a.publishDate || "";
            const pB = b.publishDate || "";
            if (!pA && !pB) return 0;
            if (!pA) return 1;
            if (!pB) return -1;
            return pB.localeCompare(pA);
        });
    } else if (currentSort === "pubDateOld") {
        videos.sort((a, b) => {
            const pA = a.publishDate || "";
            const pB = b.publishDate || "";
            if (!pA && !pB) return 0;
            if (!pA) return 1;
            if (!pB) return -1;
            return pA.localeCompare(pB);
        });
    } else if (currentSort === "createdDateNew") {
        videos.sort((a, b) => {
            const tA = a.createdTime || (a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt).getTime()) : 0);
            const tB = b.createdTime || (b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt).getTime()) : 0);
            return tB - tA;
        });
    } else if (currentSort === "createdDateOld") {
        videos.sort((a, b) => {
            const tA = a.createdTime || (a.createdAt ? (a.createdAt.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt).getTime()) : 0);
            const tB = b.createdTime || (b.createdAt ? (b.createdAt.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt).getTime()) : 0);
            return tA - tB;
        });
    } else if (currentSort === "alphabeticalAZ") {
        videos.sort((a, b) => {
            return (a.title || "").localeCompare(b.title || "");
        });
    } else if (currentSort === "alphabeticalZA") {
        videos.sort((a, b) => {
            return (b.title || "").localeCompare(a.title || "");
        });
    } else if (currentSort === "tagCountDesc") {
        videos.sort((a, b) => {
            const countA = (a.tags && Array.isArray(a.tags)) ? a.tags.length : 0;
            const countB = (b.tags && Array.isArray(b.tags)) ? b.tags.length : 0;
            return countB - countA;
        });
    } else if (currentSort === "tagCountAsc") {
        videos.sort((a, b) => {
            const countA = (a.tags && Array.isArray(a.tags)) ? a.tags.length : 0;
            const countB = (b.tags && Array.isArray(b.tags)) ? b.tags.length : 0;
            return countA - countB;
        });
    } else if (currentSort === "tagAlphabeticalAZ") {
        videos.sort((a, b) => {
            const tagA = (a.tags && Array.isArray(a.tags) && a.tags.length > 0) ? a.tags[0].toLowerCase() : "";
            const tagB = (b.tags && Array.isArray(b.tags) && b.tags.length > 0) ? b.tags[0].toLowerCase() : "";
            if (!tagA && !tagB) return 0;
            if (!tagA) return 1;
            if (!tagB) return -1;
            return tagA.localeCompare(tagB);
        });
    } else if (currentSort === "tagAlphabeticalZA") {
        videos.sort((a, b) => {
            const tagA = (a.tags && Array.isArray(a.tags) && a.tags.length > 0) ? a.tags[0].toLowerCase() : "";
            const tagB = (b.tags && Array.isArray(b.tags) && b.tags.length > 0) ? b.tags[0].toLowerCase() : "";
            if (!tagA && !tagB) return 0;
            if (!tagA) return 1;
            if (!tagB) return -1;
            return tagB.localeCompare(tagA);
        });
    }

    // Обновляем статистические счетчики и переключатель каналов
    updateStatsCounters();
    updateTabCounts();
    renderChannelSwitcher();

    const filtered = getFilteredVideos();
    const filteredIds = filtered.map(v => v.id);
    bulkSelectedVideoIds = bulkSelectedVideoIds.filter(id => filteredIds.includes(id));

    // Синхронизация верхнего чекбокса "Выделить все"
    const bulkSelectAllCheckbox = document.getElementById("bulkSelectAllCheckbox");
    if (bulkSelectAllCheckbox) {
        const isAllSelected = filtered.length > 0 && filtered.every(v => bulkSelectedVideoIds.includes(v.id));
        bulkSelectAllCheckbox.checked = isAllSelected;
    }

    updateBulkActionsToolbar();

    if (filtered.length === 0) {
        videosListContainer.innerHTML = `<div style="text-align: center; padding: 40px; color: var(--ch-text-gray); grid-column: 1 / -1; width: 100%;">Видео не найдены</div>`;
        return;
    }

    function createVideoCard(v) {
        const card = document.createElement("div");
        card.className = `video-card ${selectedVideo && selectedVideo.id === v.id ? 'active' : ''} ${(v.title && v.title.startsWith('* ')) ? 'is-shorts' : ''}`;
        card.dataset.id = v.id;

        // Настройка активации draggable при взаимодействии (для десктопа)
        if (!v.deleted && currentSort === "manual") {
            card.addEventListener('mousedown', (e) => {
                if (e.target.closest('button, input, textarea, a, select')) {
                    return;
                }
                card.setAttribute('draggable', 'true');
            });
            card.addEventListener('mouseup', () => {
                card.removeAttribute('draggable');
            });
        }

        let fallbackThumbnailSrc = 'img/idea-bulb-128x128.png';
        const ytId = parseYouTubeId(v.videoLink);
        if (ytId) {
            fallbackThumbnailSrc = `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
        }

        const isIdeaPlaceholder = (v.status || "idea") === "idea" && (!v.thumbnail || v.thumbnail.includes("placehold.co"));
        const thumbnailHtml = isIdeaPlaceholder ? `
            <div class="video-thumbnail-placeholder idea-placeholder">
                <img src="img/idea-bulb-128x128.png" alt="Идея" class="idea-bulb-icon" draggable="false">
            </div>
        ` : `
            <img src="${v.thumbnail}" alt="Превью" class="video-thumbnail-mini" draggable="false" onerror="this.onerror=null; this.src='${fallbackThumbnailSrc}';">
        `;

        if (v.deleted) {
            card.innerHTML = `
                <div class="video-card-left">
                    <div class="video-card-checkbox-wrapper" onclick="event.stopPropagation();">
                        <input type="checkbox" class="video-bulk-checkbox" data-id="${v.id}" ${bulkSelectedVideoIds.includes(v.id) ? 'checked' : ''}>
                    </div>
                    <div class="video-thumbnail-container">
                        <div class="video-thumbnail-inner">
                            ${thumbnailHtml}
                            ${(v.title && v.title.startsWith('* ')) ? `<div class="shorts-badge">${SHORTS_ICON_SVG}</div>` : ''}
                        </div>
                    </div>
                    <div class="video-info-block">
                        <h4 class="video-title">${formatVideoTitle(v.title)}</h4>
                        <div class="video-meta-tags">
                            ${(Array.isArray(v.tags) ? v.tags : []).map(tag => `<span class="meta-tag ${typeof getTagColorClass === 'function' ? getTagColorClass(tag) : ''}">${tag}</span>`).join('')}
                        </div>
                    </div>
                </div>
                <div class="video-card-right" style="gap: 12px; align-items: center; flex-direction: row; display: flex;">
                    <button class="btn-restore" title="Восстановить" style="background: none; border: none; color: var(--ch-purple); cursor: pointer; padding: 6px 12px; font-size: 0.85rem; font-weight: 600; transition: opacity 0.2s;">
                        Восстановить
                    </button>
                    <button class="btn-delete-perm" title="Удалить навсегда" style="background: none; border: none; color: #ef4444; cursor: pointer; padding: 6px 12px; font-size: 0.85rem; font-weight: 600; transition: opacity 0.2s;">
                        Удалить навсегда
                    </button>
                </div>
            `;

            // Восстановление
            card.querySelector(".btn-restore").addEventListener("click", (e) => {
                e.stopPropagation();
                restoreVideo(v.id);
            });

            // Удаление навсегда
            card.querySelector(".btn-delete-perm").addEventListener("click", (e) => {
                e.stopPropagation();
                confirmDeletePermanently(v.id);
            });
        } else {
            card.innerHTML = `
                <div class="video-card-left">
                    <div class="video-card-checkbox-wrapper" onclick="event.stopPropagation();">
                        <input type="checkbox" class="video-bulk-checkbox" data-id="${v.id}" ${bulkSelectedVideoIds.includes(v.id) ? 'checked' : ''}>
                    </div>
                    <div class="video-thumbnail-container">
                        <div class="video-thumbnail-inner">
                            ${thumbnailHtml}
                            ${(v.title && v.title.startsWith('* ')) ? `<div class="shorts-badge">${SHORTS_ICON_SVG}</div>` : ''}
                        </div>
                    </div>
                    <div class="video-info-block">
                        <h4 class="video-title">${formatVideoTitle(v.title)}</h4>
                        <div class="video-meta-tags">
                            ${(Array.isArray(v.tags) ? v.tags : []).map(tag => `<span class="meta-tag ${typeof getTagColorClass === 'function' ? getTagColorClass(tag) : ''}">${tag}</span>`).join('')}
                        </div>
                    </div>
                </div>
                <div class="video-card-right">
                    <div class="video-status-date-block">
                        ${(() => {
                    let displayStatusText = v.statusText || "Идея";
                    if (v.status === "in_progress") displayStatusText = "Черновик";
                    else if (v.status === "editing") displayStatusText = "В процессе";
                    return `<span class="status-badge ${v.status}">${displayStatusText}</span>`;
                })()}
                        ${(() => {
                    const formattedDate = formatDateToRussian(v.publishDate);
                    return formattedDate && formattedDate !== "не запланировано" ? `<span class="video-date">${formattedDate}</span>` : "";
                })()}
                    </div>
                    <button class="video-options-btn" title="Опции">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="16" height="16">
                            <circle cx="12" cy="12" r="1"></circle>
                            <circle cx="5" cy="12" r="1"></circle>
                            <circle cx="19" cy="12" r="1"></circle>
                        </svg>
                    </button>
                </div>
            `;

            // Кнопка опций (три точки)
            const optionsBtn = card.querySelector(".video-options-btn");
            if (optionsBtn) {
                optionsBtn.addEventListener("click", (e) => {
                    showVideoMenu(e, v.id, optionsBtn);
                });
            }
        }

        // Слушатель изменения чекбокса
        const bulkCb = card.querySelector(".video-bulk-checkbox");
        if (bulkCb) {
            bulkCb.addEventListener("change", (e) => {
                const vidId = v.id;
                if (e.target.checked) {
                    if (!bulkSelectedVideoIds.includes(vidId)) {
                        bulkSelectedVideoIds.push(vidId);
                    }
                } else {
                    bulkSelectedVideoIds = bulkSelectedVideoIds.filter(id => id !== vidId);
                }

                // Синхронизация общего чекбокса "Выделить все"
                const bulkSelectAllCheckbox = document.getElementById("bulkSelectAllCheckbox");
                if (bulkSelectAllCheckbox) {
                    const filtered = getFilteredVideos();
                    const isAllSelected = filtered.length > 0 && filtered.every(item => bulkSelectedVideoIds.includes(item.id));
                    bulkSelectAllCheckbox.checked = isAllSelected;
                }

                updateBulkActionsToolbar();
            });
        }

        card.addEventListener("click", (e) => {
            if (e.target.closest(".video-options-btn") || e.target.closest(".btn-restore") || e.target.closest(".btn-delete-perm") || e.target.closest(".video-card-checkbox-wrapper")) {
                return;
            }
            selectVideoItem(v.id);
        });

        // Двойной клик для переименования (только для недеструктурированных видео)
        if (!v.deleted) {
            card.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
                renameVideoInSidebar(v.id);
            });

            // Правый клик (контекстное меню)
            card.addEventListener("contextmenu", (e) => {
                showVideoMenu(e, v.id);
            });
        }

        return card;
    }

    const collapsedGroupIds = new Set(JSON.parse(localStorage.getItem("creatorhub_collapsed_groups") || "[]"));

    function checkIsShortsVideo(v) {
        if (!v) return false;
        return !!(
            v.isShorts ||
            v.type === "shorts" ||
            v.format === "shorts" ||
            (v.title && typeof v.title === "string" && v.title.trim().startsWith("*")) ||
            (v.duration && typeof v.duration === "number" && v.duration <= 60)
        );
    }

    function renderGroupedList(groups) {
        groups.forEach((group, groupIdx) => {
            if (group.videos && group.videos.length > 0) {
                const groupId = `grp_${currentGroupMode}_${groupIdx}_${group.label.replace(/[^a-zA-Z0-9а-яА-Я]/g, '_')}`;
                const isCollapsed = collapsedGroupIds.has(groupId);

                const header = document.createElement("div");
                header.className = `video-group-header${isCollapsed ? " collapsed" : ""}`;
                header.dataset.groupId = groupId;

                const svgNS = "http://www.w3.org/2000/svg";
                const chevron = document.createElementNS(svgNS, "svg");
                chevron.setAttribute("class", "video-group-chevron");
                chevron.setAttribute("viewBox", "0 0 24 24");
                chevron.setAttribute("fill", "none");
                chevron.setAttribute("stroke", "currentColor");
                chevron.setAttribute("stroke-width", "2.5");
                chevron.setAttribute("stroke-linecap", "round");
                chevron.setAttribute("stroke-linejoin", "round");
                const polyline = document.createElementNS(svgNS, "polyline");
                polyline.setAttribute("points", "6 9 12 15 18 9");
                chevron.appendChild(polyline);
                header.appendChild(chevron);

                const titleSpan = document.createElement("span");
                titleSpan.className = "video-group-title";
                titleSpan.textContent = group.label;
                header.appendChild(titleSpan);

                const badgeSpan = document.createElement("span");
                badgeSpan.className = "video-group-badge";
                badgeSpan.textContent = group.videos.length;
                header.appendChild(badgeSpan);

                const bodyContainer = document.createElement("div");
                bodyContainer.className = `video-group-body${isCollapsed ? " collapsed" : ""}`;

                group.videos.forEach(v => {
                    bodyContainer.appendChild(createVideoCard(v));
                });

                header.addEventListener("click", () => {
                    const nowCollapsed = header.classList.toggle("collapsed");
                    bodyContainer.classList.toggle("collapsed", nowCollapsed);
                    if (nowCollapsed) {
                        collapsedGroupIds.add(groupId);
                    } else {
                        collapsedGroupIds.delete(groupId);
                    }
                    localStorage.setItem("creatorhub_collapsed_groups", JSON.stringify(Array.from(collapsedGroupIds)));
                });

                videosListContainer.appendChild(header);
                videosListContainer.appendChild(bodyContainer);
            }
        });
    }

    if (currentGroupMode === "tag") {
        const tagMap = new Map();
        filtered.forEach(v => {
            const tags = Array.isArray(v.tags) && v.tags.length > 0 ? v.tags : ["Без тегов"];
            const primaryTag = tags[0];
            if (!tagMap.has(primaryTag)) {
                tagMap.set(primaryTag, []);
            }
            tagMap.get(primaryTag).push(v);
        });

        const tagEntries = Array.from(tagMap.entries());
        const namedTags = tagEntries
            .filter(([t]) => t !== "Без тегов")
            .sort(([a], [b]) => a.localeCompare(b, "ru-RU"));
        const noTagEntry = tagEntries.filter(([t]) => t === "Без тегов");

        const sortedEntries = [...namedTags, ...noTagEntry];

        const groups = sortedEntries.map(([tag, vids]) => ({
            label: tag === "Без тегов" ? tag : `#${tag}`,
            videos: vids
        }));
        renderGroupedList(groups);
    } else if (currentGroupMode === "createdMonth") {
        const monthMap = new Map();
        filtered.forEach(v => {
            let label = "Дата создания не указана";
            if (v.createdAt) {
                const d = typeof v.createdAt.toDate === "function" ? v.createdAt.toDate() : new Date(v.createdAt);
                if (!isNaN(d.getTime())) {
                    label = d.toLocaleString("ru-RU", { month: "long", year: "numeric" });
                    label = label.charAt(0).toUpperCase() + label.slice(1);
                }
            }
            if (!monthMap.has(label)) {
                monthMap.set(label, []);
            }
            monthMap.get(label).push(v);
        });
        const groups = Array.from(monthMap.entries()).map(([label, vids]) => ({ label, videos: vids }));
        renderGroupedList(groups);
    } else if (currentGroupMode === "pubMonth") {
        const monthMap = new Map();
        filtered.forEach(v => {
            let label = "Без даты публикации";
            if (v.publishDate) {
                const d = typeof v.publishDate.toDate === "function" ? v.publishDate.toDate() : new Date(v.publishDate);
                if (!isNaN(d.getTime())) {
                    label = d.toLocaleString("ru-RU", { month: "long", year: "numeric" });
                    label = label.charAt(0).toUpperCase() + label.slice(1);
                }
            }
            if (!monthMap.has(label)) {
                monthMap.set(label, []);
            }
            monthMap.get(label).push(v);
        });
        const groups = Array.from(monthMap.entries()).map(([label, vids]) => ({ label, videos: vids }));
        renderGroupedList(groups);
    } else if (currentGroupMode === "format") {
        const shorts = filtered.filter(v => checkIsShortsVideo(v));
        const longs = filtered.filter(v => !checkIsShortsVideo(v));
        const groups = [
            { label: "⚡️ Shorts (вертикальные)", videos: shorts },
            { label: "🎬 Видео (длинный формат)", videos: longs }
        ];
        renderGroupedList(groups);
    } else {
        if (currentFilter === "all" && currentMenuRoute !== "trash") {
            const statuses = [
                { id: "idea", label: "Идеи" },
                { id: "in_progress", label: "Черновик" },
                { id: "editing", label: "В процессе" },
                { id: "published", label: "Опубликовано" }
            ];
            const groups = statuses.map(s => ({
                label: s.label,
                videos: filtered.filter(v => (v.status || "idea") === s.id)
            }));
            renderGroupedList(groups);
        } else {
            filtered.forEach(v => {
                videosListContainer.appendChild(createVideoCard(v));
            });
        }
    }

    if (typeof setViewMode === "function") {
        setViewMode(currentViewMode);
    }
}

// Вспомогательные функции изменения обложки
async function uploadToImgBB(base64Image) {
    const API_KEY = 'fbd88ce7045582e4c4176c67de93ceee';
    const cleanBase64 = base64Image.split(',')[1];
    const formData = new FormData();
    formData.append('image', cleanBase64);
    const response = await fetch(`https://api.imgbb.com/1/upload?key=${API_KEY}`, {
        method: 'POST',
        body: formData
    });
    const result = await response.json();
    if (result.success) return result.data.url; else throw new Error('ImgBB Upload Failed');
}

async function updateVideoThumbnail(imageUrl) {
    if (!selectedVideo) return;
    selectedVideo.thumbnail = imageUrl;

    updateDetailThumbnailPlaceholder();

    if (currentUid) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                thumbnail: imageUrl
            });
        } catch (err) {
            console.error("Ошибка при обновлении обложки в Firestore:", err);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
        renderVideosList();
    }
}

// Модальное окно изменения обложки с вкладками (Из файла / По ссылке)
function openThumbnailModal() {
    if (!selectedVideo) return;

    const currentIconUrl = selectedVideo.thumbnail;
    const overlay = document.createElement('div');
    overlay.className = 'custom-confirm-overlay';

    overlay.innerHTML = `
        <div class="confirm-box thumbnail-confirm-box" style="padding: 24px;">
            <div class="confirm-title" style="font-size: 18px; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>
                Картинка видео
            </div>
            
            <div class="modal-tabs" style="flex-shrink: 0;">
                <button class="modal-tab active" data-tab="file">Из файла</button>
                <button class="modal-tab" data-tab="url">По ссылке</button>
            </div>

            <!-- Вкладка: Из файла -->
            <div id="tab-content-file" class="tab-content-pane">
                <div class="confirm-message" style="margin-bottom: 16px; font-size: 13px; opacity: 0.85; line-height: 1.4;">
                    Загрузите изображение, вставьте из буфера обмена (Ctrl + V) или перетащите файл в область ниже.
                </div>

                <div id="icon-dropzone" class="icon-dropzone" style="margin-bottom: 16px;">
                    <div class="dropzone-preview" style="max-width: 100%; display: flex; align-items: center; justify-content: center;">
                        <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-upload-icon lucide-upload" style="opacity: 0.6; color: var(--ch-text-gray);"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>
                    </div>
                    <div class="dropzone-text" style="font-size: 13px; font-weight: 500; margin-top: 8px;">
                        Кликните для выбора файла или перетащите его сюда
                    </div>
                </div>
            </div>

            <!-- Вкладка: По ссылке -->
            <div id="tab-content-url" class="tab-content-pane" style="display: none;">
                <div class="confirm-message" style="margin-bottom: 16px; font-size: 13px; opacity: 0.85; line-height: 1.4;">
                    Вставьте прямую ссылку на изображение в поле ниже.
                </div>
                
                <input type="text" id="modal-url-input" class="video-title-input" placeholder="https://site.com/image.png" autocomplete="off" style="width: 100%; margin-bottom: 16px; box-sizing: border-box; padding: 10px; border-radius: 8px; border: 1px solid var(--ch-border); background: var(--ch-bg);">
            </div>

            <!-- Скрытый инпут для выбора файла -->
            <input type="file" id="modalIconFileInput" accept="image/*" style="display: none;">

            <!-- Общие действия -->
            <div style="display: flex; flex-direction: column; gap: 8px; margin-top: auto; flex-shrink: 0;">
                <button class="confirm-btn-primary" id="btn-select-file" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Выбрать файл...</button>
                <button class="confirm-btn-primary" id="btn-load-link" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%; display: none;">Сохранить</button>
                
                ${currentIconUrl && !currentIconUrl.includes("placehold.co") ?
            `<button class="confirm-btn-delete" id="btn-delete-icon" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Удалить картинку</button>` :
            ''
        }
                
                <button class="confirm-btn-secondary" id="btn-close-icon-modal" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Отмена</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    const dropzone = overlay.querySelector('#icon-dropzone');
    const fileInput = overlay.querySelector('#modalIconFileInput');
    const selectFileBtn = overlay.querySelector('#btn-select-file');
    const deleteIconBtn = overlay.querySelector('#btn-delete-icon');
    const closeBtn = overlay.querySelector('#btn-close-icon-modal');

    const tabBtns = overlay.querySelectorAll('.modal-tab');
    const tabPanes = overlay.querySelectorAll('.tab-content-pane');
    const urlInput = overlay.querySelector('#modal-url-input');
    const loadLinkBtn = overlay.querySelector('#btn-load-link');

    // Переключение вкладок
    tabBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const targetTab = btn.dataset.tab;
            tabPanes.forEach(pane => pane.style.display = 'none');
            overlay.querySelector(`#tab-content-${targetTab}`).style.display = 'flex';

            if (targetTab === 'file') {
                selectFileBtn.style.display = 'block';
                loadLinkBtn.style.display = 'none';
            } else if (targetTab === 'url') {
                selectFileBtn.style.display = 'none';
                loadLinkBtn.style.display = 'block';
                if (urlInput) {
                    setTimeout(() => urlInput.focus(), 100);
                }
            }
        });
    });

    // 1. Paste handler (Ctrl + V)
    async function handlePaste(e) {
        const items = (e.clipboardData || e.originalEvent.clipboardData).items;
        for (const item of items) {
            if (item.type.indexOf("image") === 0) {
                const file = item.getAsFile();
                await processAndUpload(file);
                break;
            }
        }
    }
    document.addEventListener('paste', handlePaste);

    // 2. Drag & Drop handler
    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '#1070e5';
        dropzone.style.background = 'rgba(16, 112, 229, 0.05)';
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.style.borderColor = '';
        dropzone.style.background = '';
    });

    dropzone.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '';
        dropzone.style.background = '';
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) {
            await processAndUpload(file);
        }
    });

    // 3. Selection
    dropzone.addEventListener('click', () => fileInput.click());
    selectFileBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (file) await processAndUpload(file);
    });

    // 4. Link Upload
    loadLinkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const urlVal = urlInput.value.trim();
        if (!urlVal) return;

        try {
            setLoadingState(true);

            const proxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(urlVal)}`;
            const img = new Image();
            img.crossOrigin = "anonymous";

            img.onload = async () => {
                const canvas = document.createElement("canvas");
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0);
                const dataUrl = canvas.toDataURL("image/png");
                try {
                    const hostedUrl = await uploadToImgBB(dataUrl);
                    await updateVideoThumbnail(hostedUrl);
                    cleanup();
                } catch (e) {
                    console.error(e);
                    alert("Не удалось сохранить изображение.");
                    setLoadingState(false);
                }
            };

            img.onerror = () => {
                const directImg = new Image();
                directImg.crossOrigin = "anonymous";
                directImg.onload = async () => {
                    const canvas = document.createElement("canvas");
                    canvas.width = directImg.width;
                    canvas.height = directImg.height;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(directImg, 0, 0);
                    const dataUrl = canvas.toDataURL("image/png");
                    try {
                        const hostedUrl = await uploadToImgBB(dataUrl);
                        await updateVideoThumbnail(hostedUrl);
                        cleanup();
                    } catch (e) {
                        console.error(e);
                        alert("Не удалось сохранить изображение.");
                        setLoadingState(false);
                    }
                };
                directImg.onerror = () => {
                    alert("Не удалось загрузить изображение по указанной ссылке.");
                    setLoadingState(false);
                };
                directImg.src = urlVal;
            };

            img.src = proxyUrl;
        } catch (err) {
            console.error(err);
            alert("Ошибка загрузки.");
            setLoadingState(false);
        }
    });

    function setLoadingState(loading) {
        const tabsContainer = overlay.querySelector('.modal-tabs');
        if (loading) {
            loadLinkBtn.disabled = true;
            loadLinkBtn.innerText = 'Загрузка...';
            selectFileBtn.disabled = true;
            selectFileBtn.innerText = 'Загрузка...';
            if (tabsContainer) {
                tabsContainer.style.pointerEvents = 'none';
                tabsContainer.style.opacity = '0.5';
            }
            if (deleteIconBtn) deleteIconBtn.style.display = 'none';
            dropzone.style.pointerEvents = 'none';

            dropzone.querySelector('.dropzone-preview').innerHTML = `
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" style="animation: spin 1s linear infinite;">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" stroke-dasharray="32" stroke-dashoffset="8" fill="none" opacity="0.3"></circle>
                    <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" stroke-width="3" stroke-linecap="round"></path>
                </svg>
            `;
            dropzone.querySelector('.dropzone-text').innerText = 'Загрузка изображения...';
        } else {
            loadLinkBtn.disabled = false;
            loadLinkBtn.innerText = 'Сохранить';
            selectFileBtn.disabled = false;
            selectFileBtn.innerText = 'Выбрать файл...';
            if (tabsContainer) {
                tabsContainer.style.pointerEvents = 'auto';
                tabsContainer.style.opacity = '1';
            }
            if (deleteIconBtn) deleteIconBtn.style.display = 'block';
            dropzone.style.pointerEvents = 'auto';

            dropzone.querySelector('.dropzone-preview').innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-upload-icon lucide-upload" style="opacity: 0.6; color: var(--ch-text-gray);"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>`;
            dropzone.querySelector('.dropzone-text').innerText = 'Кликните для выбора файла или перетащите его сюда';
        }
    }

    function cleanup() {
        overlay.remove();
        document.removeEventListener('paste', handlePaste);
    }

    // 5. Delete Cover with custom confirmation modal
    if (deleteIconBtn) {
        deleteIconBtn.addEventListener('click', async () => {
            const confirmOverlay = document.createElement('div');
            confirmOverlay.className = 'confirm-modal-overlay';
            confirmOverlay.style.zIndex = '10002';

            confirmOverlay.innerHTML = `
                <div class="confirm-modal-card">
                    <h3 class="confirm-modal-title">Удалить обложку?</h3>
                    <p class="confirm-modal-desc">Вы точно хотите удалить обложку? Это вернет стандартное изображение.</p>
                    <div class="confirm-modal-actions">
                        <button class="confirm-btn-cancel" id="btn-cancel-delete-cover">Отмена</button>
                        <button class="confirm-btn-danger" id="btn-confirm-delete-cover">Удалить</button>
                    </div>
                </div>
            `;

            document.body.appendChild(confirmOverlay);
            confirmOverlay.style.display = 'flex';

            confirmOverlay.querySelector('#btn-cancel-delete-cover').onclick = () => {
                confirmOverlay.remove();
            };

            confirmOverlay.querySelector('#btn-confirm-delete-cover').onclick = async () => {
                confirmOverlay.remove();
                cleanup();
                const defaultPlaceholder = "https://placehold.co/600x338/e2e8f0/475569?text=New+Video";
                await updateVideoThumbnail(defaultPlaceholder);
            };

            confirmOverlay.addEventListener('click', (e) => {
                if (e.target === confirmOverlay) {
                    confirmOverlay.remove();
                }
            });
        });
    }

    // 6. Cancel / Close
    closeBtn.addEventListener('click', cleanup);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            cleanup();
        }
    });

    // Upload & Process
    async function processAndUpload(file) {
        setLoadingState(true);
        const reader = new FileReader();
        reader.onload = async function (evt) {
            try {
                const hostedUrl = await uploadToImgBB(evt.target.result);
                await updateVideoThumbnail(hostedUrl);
                cleanup();
            } catch (err) {
                console.error(err);
                alert("Не удалось загрузить изображение.");
                setLoadingState(false);
            }
        };
        reader.readAsDataURL(file);
    }
}

// Функция выбора видео
function selectVideoItem(id) {
    selectedVideo = videos.find(v => v.id === id);

    // Обновляем класс active в списке
    document.querySelectorAll(".video-card").forEach(card => {
        if (card.dataset.id === id) {
            card.classList.add("active");
        } else {
            card.classList.remove("active");
        }
    });

    if (!selectedVideo) return;

    // Обновляем класс shorts для обложки в сайдбаре
    const detailThumbnailWrapper = document.querySelector(".detail-thumbnail-wrapper");
    const detailShortsBadge = document.getElementById("detailShortsBadge");
    if (detailThumbnailWrapper) {
        if (selectedVideo.title && selectedVideo.title.startsWith("* ")) {
            detailThumbnailWrapper.classList.add("is-shorts");
            if (detailShortsBadge) {
                detailShortsBadge.innerHTML = SHORTS_ICON_SVG;
                detailShortsBadge.style.display = "flex";
            }
        } else {
            detailThumbnailWrapper.classList.remove("is-shorts");
            if (detailShortsBadge) {
                detailShortsBadge.style.display = "none";
                detailShortsBadge.innerHTML = "";
            }
        }
    }

    // Заполнение детального вида
    updateDetailThumbnailPlaceholder();
    detailTitle.innerHTML = formatVideoTitle(selectedVideo.title);

    const btnChangeThumbnail = document.getElementById("btnChangeThumbnail");
    if (btnChangeThumbnail) {
        btnChangeThumbnail.style.display = "block";
    }

    // Статус
    if (detailStatusSelect) {
        detailStatusSelect.value = selectedVideo.status || "idea";
        detailStatusSelect.className = `status-select ${selectedVideo.status || "idea"}`;
    }
    detailStatusDot.className = `status-dot ${selectedVideo.status || "idea"}`;
    updateSidebarStatusPill(selectedVideo.status || "idea");

    // Вкладка: Информация
    if (infoDescription && document.activeElement !== infoDescription) {
        infoDescription.value = selectedVideo.description || "";
    }
    if (infoDescriptionViewer) {
        updateDescriptionViewer(selectedVideo.description);
        if (infoDescription) infoDescription.style.display = "none";
        infoDescriptionViewer.style.display = "block";
    }

    renderTags();

    const pubDateFormatted = formatDateToRussian(selectedVideo.publishDate);
    if (infoDate) {
        infoDate.textContent = pubDateFormatted;
    }
    selectedDueDate = selectedVideo.publishDate || "";
    if (dueDateBtnText) {
        dueDateBtnText.textContent = pubDateFormatted !== "не запланировано" ? pubDateFormatted : "Выбрать дату";
    }
    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.style.display = selectedVideo.publishDate ? "flex" : "none";
    }

    if (infoCreatedDate) {
        let createdTimestamp = null;
        if (selectedVideo.createdTime) {
            createdTimestamp = selectedVideo.createdTime;
        } else if (selectedVideo.createdAt) {
            if (selectedVideo.createdAt.toDate && typeof selectedVideo.createdAt.toDate === "function") {
                createdTimestamp = selectedVideo.createdAt.toDate().getTime();
            } else {
                createdTimestamp = new Date(selectedVideo.createdAt).getTime();
            }
        }
        infoCreatedDate.textContent = formatCreatedDate(createdTimestamp);
    }

    if (selectedVideo.publishDate) {
        const parts = selectedVideo.publishDate.split('-');
        if (parts.length === 3) {
            calendarYear = parseInt(parts[0], 10);
            calendarMonth = parseInt(parts[1], 10) - 1;
        }
    } else {
        calendarYear = new Date().getFullYear();
        calendarMonth = new Date().getMonth();
    }

    // Вкладка: Референсы
    if (referencesContent && document.activeElement !== referencesContent) {
        referencesContent.innerHTML = selectedVideo.references || "";
        normalizeEditorContent(referencesContent);
    }

    // Вкладка: Настройки
    if (settingVideoLink && document.activeElement !== settingVideoLink) {
        settingVideoLink.value = selectedVideo.videoLink || "";
    }

    const settingVideoChannel = document.getElementById("settingVideoChannel");
    if (settingVideoChannel) {
        settingVideoChannel.innerHTML = "";

        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "Без канала";
        settingVideoChannel.appendChild(defaultOpt);

        if (channels && channels.length > 0) {
            channels.forEach(ch => {
                const opt = document.createElement("option");
                opt.value = ch.id;
                opt.textContent = ch.name;
                settingVideoChannel.appendChild(opt);
            });
        }
        settingVideoChannel.value = selectedVideo.channelId || "";
    }

    migrateVideosData(videos);
    renderSelectedVideoButtons();

    // Обновляем состояние кнопок
    updateNotionButtonState();

    if (typeof initTooltips === "function") {
        initTooltips();
    }

    // Показываем контент, скрываем заглушку
    const emptyStateEl = document.getElementById("detailSidebarEmptyState");
    const contentWrapperEl = document.getElementById("detailSidebarContentWrapper");
    if (emptyStateEl) emptyStateEl.style.display = "none";
    if (contentWrapperEl) contentWrapperEl.style.display = "block";

    if (window.innerWidth <= 900) {
        openDetailSidebarMobile();
    } else {
        if (detailSidebar) {
            detailSidebar.style.display = "flex";
        }
        if (detailSidebarResizer) {
            detailSidebarResizer.style.display = "block";
        }
    }
}

function updateDetailThumbnailPlaceholder() {
    if (!selectedVideo) return;
    const detailImage = document.getElementById("detailImage");
    const detailImagePlaceholder = document.getElementById("detailImagePlaceholder");

    const isDetailIdeaPlaceholder = (selectedVideo.status || "idea") === "idea" && (!selectedVideo.thumbnail || selectedVideo.thumbnail.includes("placehold.co"));

    if (isDetailIdeaPlaceholder) {
        if (detailImage) detailImage.style.display = "none";
        if (detailImagePlaceholder) detailImagePlaceholder.style.display = "flex";
    } else {
        if (detailImage) {
            detailImage.style.display = "block";
            detailImage.src = selectedVideo.thumbnail;
            detailImage.onerror = () => {
                detailImage.onerror = null;
                const ytId = parseYouTubeId(selectedVideo.videoLink);
                if (ytId) {
                    detailImage.src = `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
                } else {
                    detailImage.style.display = "none";
                    if (detailImagePlaceholder) detailImagePlaceholder.style.display = "flex";
                }
            };
        }
        if (detailImagePlaceholder) detailImagePlaceholder.style.display = "none";
    }
}

// Функция рендера файлов удалена так как вкладка файлы заменена на референсы

// Функция рендера чек-листа удалена, так как чек-лист скрыт/удален по запросу пользователя

// === Firebase Auth & Firestore Sync ===
let currentUid = null;
let unsubscribeVideos = null;
let db = null;

window.addEventListener('authChanged', (e) => {
    const user = e.detail.user;
    currentUid = user ? user.uid : null;
    db = window.db || getFirestore();

    if (currentUid) {
        // Загрузка глобальных кнопок пользователя из Firestore
        getDoc(doc(db, 'users', currentUid)).then((docSnap) => {
            if (docSnap.exists()) {
                const userData = docSnap.data();
                if (userData && userData.globalButtons && Array.isArray(userData.globalButtons)) {
                    userData.globalButtons.forEach(fireBtn => {
                        const localIdx = globalButtons.findIndex(b => b.id === fireBtn.id);
                        if (localIdx >= 0) {
                            globalButtons[localIdx].name = fireBtn.name;
                            if (fireBtn.iconUrl !== undefined) {
                                globalButtons[localIdx].iconUrl = fireBtn.iconUrl;
                            }
                        } else {
                            globalButtons.push(fireBtn);
                        }
                    });
                    if (!globalButtons.some(b => b.id === "gb_whiteboard")) {
                        globalButtons.push({
                            id: "gb_whiteboard",
                            name: "Доска",
                            isSystem: true
                        });
                    }
                    if (!globalButtons.some(b => b.id === "gb_youtube_studio")) {
                        globalButtons.push({
                            id: "gb_youtube_studio",
                            name: "YouTube Studio",
                            isSystem: true
                        });
                    }
                    localStorage.setItem("creatorhub_global_buttons", JSON.stringify(globalButtons));
                    recoverMissingGlobalButtons();
                    renderSelectedVideoButtons();
                    updateNotionButtonState();
                } else {
                    updateDoc(doc(db, "users", currentUid), {
                        globalButtons: globalButtons
                    }).catch(err => console.error("Error seeding Firestore globalButtons:", err));
                }

                // Синхронизация каналов
                if (userData && userData.channels && Array.isArray(userData.channels)) {
                    channels = userData.channels;
                    localStorage.setItem("creatorhub_channels", JSON.stringify(channels));
                    const visibleChannels = channels.filter(c => !c.hidden);
                    if (visibleChannels.length > 0 && (!currentChannelId || (!visibleChannels.some(c => c.id === currentChannelId) && currentChannelId !== "no_channel"))) {
                        currentChannelId = visibleChannels[0].id;
                        localStorage.setItem("creatorhub_current_channel_id", currentChannelId);
                    }
                    renderChannelSwitcher();
                    renderVideosList();
                    updateStatsCounters();
                    handleHashRoute();
                } else {
                    updateDoc(doc(db, "users", currentUid), {
                        channels: channels
                    }).catch(err => console.error("Error seeding Firestore channels:", err));
                }
            }
        }).catch((err) => {
            console.error("Error loading profile details from Firestore:", err);
        });

        // Подписка на коллекцию видео в Firestore
        const q = query(collection(db, "users", currentUid, "videos"), orderBy("createdAt", "asc"));
        if (unsubscribeVideos) unsubscribeVideos();
        unsubscribeVideos = onSnapshot(q, (snapshot) => {
            videos = [];
            const now = Date.now();
            const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

            snapshot.forEach(docSnap => {
                const data = docSnap.data();

                // Автоматическое удаление навсегда через 30 дней
                if (data.deleted === true && data.deletedAt) {
                    try {
                        let delTime;
                        if (typeof data.deletedAt.toDate === "function") {
                            delTime = data.deletedAt.toDate().getTime();
                        } else {
                            delTime = new Date(data.deletedAt).getTime();
                        }
                        if (now - delTime > THIRTY_DAYS_MS) {
                            deleteDoc(doc(db, "users", currentUid, "videos", docSnap.id));
                            return; // Пропускаем
                        }
                    } catch (e) {
                        console.error("Ошибка автоудаления из корзины:", e);
                    }
                }

                videos.push({
                    id: docSnap.id,
                    ...data
                });
            });

            renderVideosList();

            const filtered = getFilteredVideos();
            if (filtered.length > 0) {
                if (selectedVideo && filtered.some(v => v.id === selectedVideo.id)) {
                    selectVideoItem(selectedVideo.id);
                } else {
                    selectedVideo = null;
                    clearDetailSidebar();
                }
            } else {
                selectedVideo = null;
                clearDetailSidebar();
            }

            syncAllVideoBoardsToVideoFolder();
        });
    } else {
        if (unsubscribeVideos) {
            unsubscribeVideos();
            unsubscribeVideos = null;
        }
        // Загрузка локальных данных с автоудалением
        let localData = JSON.parse(localStorage.getItem("local_videos")) || [];
        const now = Date.now();
        const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
        let needsSave = false;

        videos = localData.filter(v => {
            if (v.deleted === true && v.deletedAt) {
                if (now - v.deletedAt > THIRTY_DAYS_MS) {
                    needsSave = true;
                    return false;
                }
            }
            return true;
        });

        if (needsSave) {
            localStorage.setItem("local_videos", JSON.stringify(videos));
        }

        if (videos.length === 0) {
            videos = [...initialVideos];
        }

        renderVideosList();

        const filtered = getFilteredVideos();
        if (filtered.length > 0) {
            if (selectedVideo && filtered.some(v => v.id === selectedVideo.id)) {
                selectVideoItem(selectedVideo.id);
            } else {
                selectedVideo = null;
                clearDetailSidebar();
            }
        } else {
            clearDetailSidebar();
        }

        syncAllVideoBoardsToVideoFolder();
    }

    // Welcome Greeting Name
    const welcomeUserName = document.getElementById('welcomeUserName');
    if (welcomeUserName) {
        welcomeUserName.textContent = user ? (user.displayName || "Пользователь") : "Max";
    }

    // Settings Profile Card
    const settingsProfileAvatar = document.getElementById('settingsProfileAvatar');
    const settingsProfileName = document.getElementById('settingsProfileName');
    const settingsEmailText = document.getElementById('settingsEmailText');

    if (settingsProfileName) {
        settingsProfileName.textContent = user ? (user.displayName || "Пользователь") : "Max";
    }
    if (settingsEmailText) {
        settingsEmailText.textContent = user ? user.email : "--";
    }
    if (settingsProfileAvatar) {
        if (user && user.photoURL) {
            settingsProfileAvatar.src = user.photoURL;
        } else {
            const letter = (user && user.displayName) ? user.displayName[0] : "U";
            settingsProfileAvatar.src = `https://via.placeholder.com/64/CCCCCC/FFFFFF?text=${letter}`;
        }
    }
});

// Click on logo to open profile menu (AuthModal)
const sidebarLogo = document.getElementById('sidebarLogo');
if (sidebarLogo) {
    sidebarLogo.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.openAuthModal === 'function') {
            window.openAuthModal(sidebarLogo);
        } else {
            console.warn("Auth widget not loaded yet");
        }
    });
}

// === Settings Modal Logic ===
const settingsModal = document.getElementById('settingsModal');
const menuSettings = document.getElementById('menuSettings');
const btnSettingsClose = document.getElementById('btnSettingsClose');

function openSettingsModal() {
    if (settingsModal) {
        settingsModal.style.display = 'flex';
        renderSettingsChannels();
    }
}

function closeSettingsModal() {
    if (settingsModal) {
        settingsModal.style.display = 'none';
    }
}

function switchSettingsTab(tabName) {
    const tabs = document.querySelectorAll('#settingsModal .settings-menu-item');
    const panes = document.querySelectorAll('#settingsModal .settings-tab-pane');

    tabs.forEach(tab => {
        if (tab.getAttribute('data-tab') === tabName) {
            tab.classList.add('active');
        } else {
            tab.classList.remove('active');
        }
    });

    panes.forEach(pane => {
        if (pane.id === `tab-${tabName}`) {
            pane.style.display = 'block';
        } else {
            pane.style.display = 'none';
        }
    });
}

if (menuSettings) {
    menuSettings.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openSettingsModal();
    });
}

if (btnSettingsClose) {
    btnSettingsClose.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSettingsModal();
    });
}

if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
        if (e.target === settingsModal) {
            closeSettingsModal();
        }
    });

    // Tab buttons click handling
    const tabBtns = settingsModal.querySelectorAll('.settings-menu-item');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tabName = btn.getAttribute('data-tab');
            switchSettingsTab(tabName);
        });
    });
}

// === Очистка сайдбара деталей ===
function clearDetailSidebar() {
    detailImage.src = "https://placehold.co/600x338?text=Select+Video";
    detailTitle.textContent = "Выберите видео из списка";

    const detailThumbnailWrapper = document.querySelector(".detail-thumbnail-wrapper");
    if (detailThumbnailWrapper) {
        detailThumbnailWrapper.classList.remove("is-shorts");
    }
    const detailShortsBadge = document.getElementById("detailShortsBadge");
    if (detailShortsBadge) {
        detailShortsBadge.style.display = "none";
        detailShortsBadge.innerHTML = "";
    }

    const btnChangeThumbnail = document.getElementById("btnChangeThumbnail");
    if (btnChangeThumbnail) {
        btnChangeThumbnail.style.display = "none";
    }
    if (detailStatusSelect) {
        detailStatusSelect.value = "idea";
    }
    detailStatusDot.className = "status-dot";
    updateSidebarStatusPill("idea");
    if (infoDescription) infoDescription.value = "";
    if (infoDescriptionViewer) {
        infoDescriptionViewer.innerHTML = "";
    }
    infoTags.innerHTML = "";
    if (infoDate) {
        infoDate.textContent = "не запланировано";
    }
    if (infoCreatedDate) {
        infoCreatedDate.textContent = "--";
    }
    selectedDueDate = "";
    if (dueDateBtnText) {
        dueDateBtnText.textContent = "Выбрать дату";
    }
    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.style.display = "none";
    }
    if (referencesContent) referencesContent.innerHTML = "";
    if (settingVideoLink) settingVideoLink.value = "";
    renderSelectedVideoButtons();
    updateNotionButtonState();

    // Снимаем выделение со всех карточек видео
    document.querySelectorAll(".video-card").forEach(card => {
        card.classList.remove("active");
    });

    // Переключаем видимость заглушки / контента
    const emptyStateEl = document.getElementById("detailSidebarEmptyState");
    const contentWrapperEl = document.getElementById("detailSidebarContentWrapper");
    if (window.innerWidth > 900) {
        if (emptyStateEl) emptyStateEl.style.display = "flex";
        if (contentWrapperEl) contentWrapperEl.style.display = "none";
    } else {
        if (emptyStateEl) emptyStateEl.style.display = "none";
        if (contentWrapperEl) contentWrapperEl.style.display = "block";
    }
}

// === Создание нового видео ===
async function addVideo() {
    const minOrder = videos.length > 0 ? Math.min(...videos.map(v => v.order || 0)) : 0;
    const defaultStatus = currentFilter !== "all" ? currentFilter : "idea";
    let statusText = "Идея";
    if (defaultStatus === "in_progress") statusText = "Черновик";
    else if (defaultStatus === "editing") statusText = "В процессе";
    else if (defaultStatus === "published") statusText = "Опубликовано";

    const activeChannelId = currentChannelId || (channels[0] ? channels[0].id : null);
    const newVideoData = {
        title: "Новое видео",
        status: defaultStatus,
        statusText: statusText,
        tags: [],
        date: "не запланировано",
        dateLabel: "не запланировано",
        publishDate: "",
        order: minOrder - 1000,
        thumbnail: "https://placehold.co/600x338/e2e8f0/475569?text=New+Video",
        description: "",
        playlist: "",
        link: "",
        notes: "",
        checklist: [],
        files: [],
        channelId: activeChannelId
    };

    if (currentUid) {
        try {
            const docRef = await addDoc(collection(db, "users", currentUid, "videos"), {
                ...newVideoData,
                createdAt: serverTimestamp()
            });
            renameVideoInSidebar(docRef.id);
        } catch (err) {
            console.error("Ошибка при создании видео в Firestore:", err);
        }
    } else {
        // Локальный режим
        const id = "local_" + Date.now();
        const localVideo = { id, ...newVideoData, createdAt: Date.now() };
        videos.push(localVideo);
        localStorage.setItem("local_videos", JSON.stringify(videos));
        renderVideosList();
        renameVideoInSidebar(id);
    }
}

// === Переименование видео в сайдбаре ===
function renameVideoInSidebar(id) {
    selectVideoItem(id);
    setTimeout(() => {
        if (detailTitle) {
            detailTitle.click();
        }
    }, 150);
}

// === Инлайн переименование видео ===
function enableInlineRename(cardEl, id, oldTitle) {
    if (cardEl.classList.contains("editing")) return;
    cardEl.classList.add("editing");

    const infoBlock = cardEl.querySelector(".video-info-block");
    if (!infoBlock) return;

    infoBlock.innerHTML = `<input type="text" class="video-title-input" value="${oldTitle.replace(/"/g, '&quot;')}" maxlength="100">`;
    const input = infoBlock.querySelector(".video-title-input");
    input.focus();
    input.select();

    let committed = false;

    async function commitRename() {
        if (committed) return;
        committed = true;

        const newTitle = input.value.trim() || oldTitle;
        cardEl.classList.remove("editing");

        // Восстанавливаем нормальный вид списка
        renderVideosList();

        if (newTitle !== oldTitle) {
            syncVideoWhiteboardTitle(id, newTitle);
            if (currentUid) {
                try {
                    await updateDoc(doc(db, "users", currentUid, "videos", id), {
                        title: newTitle
                    });
                } catch (err) {
                    console.error("Ошибка при обновлении названия в Firestore:", err);
                }
            } else {
                const v = videos.find(video => video.id === id);
                if (v) {
                    v.title = newTitle;
                    localStorage.setItem("local_videos", JSON.stringify(videos));
                    renderVideosList();
                    if (selectedVideo && selectedVideo.id === id) {
                        selectVideoItem(id);
                    }
                }
            }
        }
    }

    input.addEventListener("blur", commitRename);
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            commitRename();
        } else if (e.key === "Escape") {
            input.value = oldTitle;
            commitRename();
        }
    });
}

// === Управление меню действий видео ===
const videoActionsDropdown = document.getElementById("videoActionsDropdown");
let activeMenuVideoId = null;

function showVideoMenu(e, videoId, triggerEl = null) {
    e.preventDefault();
    e.stopPropagation();

    activeMenuVideoId = videoId;
    videoActionsDropdown.style.display = "flex";

    // Подсвечиваем текущий статус видео в меню
    const video = videos.find(v => v.id === videoId);
    if (video) {
        const currentStatus = video.status || "idea";
        const statusBtns = videoActionsDropdown.querySelectorAll(".status-opt-btn");
        statusBtns.forEach(btn => {
            if (btn.dataset.status === currentStatus) {
                btn.classList.add("active");
            } else {
                btn.classList.remove("active");
            }
        });
    }

    // Позиционируем меню относительно .main-content
    const mainContent = document.querySelector(".main-content");
    const contentRect = mainContent ? mainContent.getBoundingClientRect() : { left: 0, top: 0 };
    const scrollLeft = mainContent ? mainContent.scrollLeft : 0;
    const scrollTop = mainContent ? mainContent.scrollTop : 0;

    if (triggerEl && (!e.clientX || e.type !== "contextmenu")) {
        const rect = triggerEl.getBoundingClientRect();
        videoActionsDropdown.style.position = "absolute";
        videoActionsDropdown.style.left = `${rect.left - contentRect.left + scrollLeft - 150}px`;
        videoActionsDropdown.style.top = `${rect.bottom - contentRect.top + scrollTop + 6}px`;
    } else {
        videoActionsDropdown.style.position = "absolute";
        let x = e.clientX - contentRect.left + scrollLeft;
        let y = e.clientY - contentRect.top + scrollTop;

        const menuWidth = 200;
        const menuHeight = 180;
        if (mainContent) {
            if (x + menuWidth > mainContent.scrollWidth) {
                x = mainContent.scrollWidth - menuWidth - 10;
            }
            if (e.clientY + menuHeight > window.innerHeight) {
                y = y - menuHeight;
            }
        }

        videoActionsDropdown.style.left = `${x}px`;
        videoActionsDropdown.style.top = `${y}px`;
    }
}

// Закрытие меню по клику в любом месте
document.addEventListener("click", (e) => {
    if (videoActionsDropdown && !e.target.closest(".video-options-btn") && !videoActionsDropdown.contains(e.target)) {
        videoActionsDropdown.style.display = "none";
    }
});

document.addEventListener("contextmenu", (e) => {
    if (videoActionsDropdown && !e.target.closest(".video-card") && !videoActionsDropdown.contains(e.target)) {
        videoActionsDropdown.style.display = "none";
    }
});

// Слушатели меню действий
document.getElementById("btnVideoRename").addEventListener("click", (e) => {
    e.stopPropagation();
    videoActionsDropdown.style.display = "none";
    if (activeMenuVideoId) {
        renameVideoInSidebar(activeMenuVideoId);
    }
});

document.getElementById("btnVideoSelect").addEventListener("click", (e) => {
    e.stopPropagation();
    videoActionsDropdown.style.display = "none";
    if (activeMenuVideoId) {
        isBulkSelectionMode = true;
        if (!bulkSelectedVideoIds.includes(activeMenuVideoId)) {
            bulkSelectedVideoIds.push(activeMenuVideoId);
        }
        updateBulkActionsToolbar();
        renderVideosList();
    }
});

document.getElementById("btnVideoMoveToChannel").addEventListener("click", async (e) => {
    e.stopPropagation();
    videoActionsDropdown.style.display = "none";
    if (!activeMenuVideoId) return;

    const v = videos.find(item => item.id === activeMenuVideoId);
    if (!v) return;

    const customButtons = channels.map(ch => ({
        text: ch.name,
        val: ch.id,
        style: { background: "var(--ch-purple)", borderColor: "var(--ch-purple)" }
    }));
    customButtons.push({
        text: "Без канала",
        val: "no_channel",
        style: { background: "var(--ch-text-gray)", borderColor: "var(--ch-text-gray)" }
    });
    customButtons.push({
        text: "Отмена",
        val: "cancel",
        type: "cancel"
    });

    const targetChId = await showCustomConfirm(
        "Переместить видео",
        `Выберите канал для перемещения видео "${v.title}":`,
        customButtons
    );

    if (targetChId === "cancel" || !targetChId) return;

    const finalChId = targetChId === "no_channel" ? "" : targetChId;
    v.channelId = finalChId;

    if (currentUid && db) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", activeMenuVideoId), {
                channelId: finalChId
            });
        } catch (err) {
            console.error("Error moving single video:", err);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }

    renderVideosList();
    updateStatsCounters();
    renderChannelSwitcher();
});

const confirmDeleteVideoModal = document.getElementById("confirmDeleteVideoModal");
const confirmDeleteVideoTitle = document.getElementById("confirmDeleteVideoTitle");
const btnConfirmDeleteVideoCancel = document.getElementById("btnConfirmDeleteVideoCancel");
const btnConfirmDeleteVideoConfirm = document.getElementById("btnConfirmDeleteVideoConfirm");

// Функция восстановления видео
async function restoreVideo(id) {
    if (currentUid) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", id), {
                deleted: false,
                deletedAt: null
            });
        } catch (err) {
            console.error("Ошибка при восстановлении видео в Firestore:", err);
        }
    } else {
        const v = videos.find(video => video.id === id);
        if (v) {
            v.deleted = false;
            v.deletedAt = null;
            localStorage.setItem("local_videos", JSON.stringify(videos));
            updateViewForRoute();
        }
    }
}

// Функция подтверждения удаления навсегда
function confirmDeletePermanently(id) {
    const video = videos.find(v => v.id === id);
    if (!video) return;

    isDeletePermanentMode = true;
    activeMenuVideoId = id;

    confirmDeleteVideoTitle.textContent = video.title;
    const modalDesc = document.querySelector("#confirmDeleteVideoModal .confirm-modal-desc");
    if (modalDesc) {
        modalDesc.innerHTML = `Видео <strong>${video.title}</strong> будет удалено безвозвратно. Это действие нельзя отменить.`;
    }
    confirmDeleteVideoModal.style.display = "flex";
}

document.getElementById("btnVideoDelete").addEventListener("click", (e) => {
    e.stopPropagation();
    videoActionsDropdown.style.display = "none";
    if (activeMenuVideoId) {
        const video = videos.find(v => v.id === activeMenuVideoId);
        if (video) {
            isDeletePermanentMode = false;
            confirmDeleteVideoTitle.textContent = video.title;
            const modalDesc = document.querySelector("#confirmDeleteVideoModal .confirm-modal-desc");
            if (modalDesc) {
                modalDesc.innerHTML = `Видео <strong>${video.title}</strong> будет перемещено в корзину.`;
            }
            confirmDeleteVideoModal.style.display = "flex";
        }
    }
});

btnConfirmDeleteVideoCancel.addEventListener("click", () => {
    confirmDeleteVideoModal.style.display = "none";
});

btnConfirmDeleteVideoConfirm.addEventListener("click", async () => {
    confirmDeleteVideoModal.style.display = "none";
    if (activeMenuVideoId) {
        if (isDeletePermanentMode) {
            if (activeMenuVideoId === "all_trash") {
                const deletedVideos = videos.filter(v => v.deleted);
                if (currentUid) {
                    try {
                        const deletePromises = deletedVideos.map(v =>
                            deleteDoc(doc(db, "users", currentUid, "videos", v.id))
                        );
                        await Promise.all(deletePromises);
                    } catch (err) {
                        console.error("Ошибка при очистке корзины в Firestore:", err);
                    }
                } else {
                    videos = videos.filter(v => !v.deleted);
                    localStorage.setItem("local_videos", JSON.stringify(videos));
                    updateViewForRoute();
                }
            } else {
                if (currentUid) {
                    try {
                        await deleteDoc(doc(db, "users", currentUid, "videos", activeMenuVideoId));
                    } catch (err) {
                        console.error("Ошибка при удалении видео из Firestore:", err);
                    }
                } else {
                    videos = videos.filter(v => v.id !== activeMenuVideoId);
                    localStorage.setItem("local_videos", JSON.stringify(videos));
                    updateViewForRoute();
                }
            }
        } else {
            // Мягкое удаление (в корзину)
            if (currentUid) {
                try {
                    await updateDoc(doc(db, "users", currentUid, "videos", activeMenuVideoId), {
                        deleted: true,
                        deletedAt: serverTimestamp()
                    });
                } catch (err) {
                    console.error("Ошибка при перемещении видео в корзину:", err);
                }
            } else {
                const v = videos.find(video => video.id === activeMenuVideoId);
                if (v) {
                    v.deleted = true;
                    v.deletedAt = Date.now();
                    localStorage.setItem("local_videos", JSON.stringify(videos));
                    updateViewForRoute();
                }
            }
        }
    }
});

confirmDeleteVideoModal.addEventListener("click", (e) => {
    if (e.target === confirmDeleteVideoModal) {
        confirmDeleteVideoModal.style.display = "none";
    }
});

// Обработчики для модального окна подтверждения удаления ссылки/карточки из описания
if (confirmDeleteLinkModal) {
    btnConfirmDeleteLinkCancel.addEventListener("click", () => {
        confirmDeleteLinkModal.style.display = "none";
        cardToDelete = null;
    });

    btnConfirmDeleteLinkConfirm.addEventListener("click", () => {
        if (cardToDelete) {
            const parent = cardToDelete.parentNode;
            cardToDelete.parentNode.removeChild(cardToDelete);

            // Если после удаления карточки родительский блок остался пустым, нормализуем его
            if (parent && parent.textContent.trim() === "" && parent.innerHTML.trim() === "") {
                parent.innerHTML = "<br>";
            }

            normalizeEditorContent(referencesContent);

            selectedVideo.references = referencesContent.innerHTML;
            saveVideoData("references", selectedVideo.references);
        }
        confirmDeleteLinkModal.style.display = "none";
        cardToDelete = null;
    });

    confirmDeleteLinkModal.addEventListener("click", (e) => {
        if (e.target === confirmDeleteLinkModal) {
            confirmDeleteLinkModal.style.display = "none";
            cardToDelete = null;
        }
    });
}

// === ЛОГИКА РЕЗАЙЗЕРА ПРАВОГО САЙДБАРА ===
function initDetailSidebarResizer() {
    const resizer = document.getElementById("detailSidebarResizer");
    const sidebar = document.getElementById("detailSidebar");
    if (!resizer || !sidebar) return;

    let isResizing = false;
    let currentWidth = 380;

    const savedWidth = localStorage.getItem("creatorhub_detail_sidebar_width");
    if (savedWidth) {
        currentWidth = parseInt(savedWidth, 10);
        document.documentElement.style.setProperty("--detail-sidebar-width", currentWidth + "px");
    }

    resizer.addEventListener("mousedown", (e) => {
        isResizing = true;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        resizer.classList.add("resizing");
    });

    document.addEventListener("mousemove", (e) => {
        if (!isResizing) return;
        let newWidth = window.innerWidth - e.clientX;
        if (newWidth < 300) newWidth = 300;
        if (newWidth > 600) newWidth = 600;
        currentWidth = newWidth;
        document.documentElement.style.setProperty("--detail-sidebar-width", currentWidth + "px");
    });

    document.addEventListener("mouseup", () => {
        if (isResizing) {
            isResizing = false;
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
            resizer.classList.remove("resizing");
            localStorage.setItem("creatorhub_detail_sidebar_width", currentWidth + "px");
        }
    });
}

// === ОБРАБОТЧИКИ КНОПОК СТАТУСА В КОНТЕКСТНОМ МЕНЮ ===
const statusOptButtons = videoActionsDropdown.querySelectorAll(".status-opt-btn");
statusOptButtons.forEach(btn => {
    btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        videoActionsDropdown.style.display = "none";

        if (!activeMenuVideoId) return;
        const newStatus = btn.dataset.status;
        let statusText = "Идея";
        if (newStatus === "in_progress") statusText = "Черновик";
        else if (newStatus === "editing") statusText = "В процессе";
        else if (newStatus === "published") statusText = "Опубликовано";

        // Обновляем статус в массиве
        const video = videos.find(v => v.id === activeMenuVideoId);
        if (video) {
            video.status = newStatus;
            video.statusText = statusText;
        }

        // Если это выбранное видео, обновляем правую панель
        if (selectedVideo && selectedVideo.id === activeMenuVideoId) {
            selectedVideo.status = newStatus;
            selectedVideo.statusText = statusText;
            if (detailStatusSelect) {
                detailStatusSelect.value = newStatus;
                detailStatusSelect.className = `status-select ${newStatus}`;
            }
            detailStatusDot.className = `status-dot ${newStatus}`;
            updateSidebarStatusPill(newStatus);
            updateDetailThumbnailPlaceholder();
        }

        if (currentUid) {
            try {
                await updateDoc(doc(db, "users", currentUid, "videos", activeMenuVideoId), {
                    status: newStatus,
                    statusText: statusText
                });
            } catch (err) {
                console.error("Ошибка при обновлении статуса из меню в Firestore:", err);
            }
        } else {
            localStorage.setItem("local_videos", JSON.stringify(videos));
            renderVideosList();
        }
    });
});

// === ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ДЛЯ СИНХРОНИЗАЦИИ ДАННЫХ И КНОПОК ===
async function saveVideoData(field, value) {
    if (!selectedVideo) return;
    if (currentUid) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                [field]: value
            });
        } catch (err) {
            console.error(`Ошибка при сохранении поля ${field} в Firestore:`, err);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }
}

function getYouTubeId(url) {
    if (!url) return null;
    try {
        const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
        const match = url.match(regExp);
        if (match && match[2].length === 11) {
            return match[2];
        }
    } catch (e) {
        console.error(e);
    }
    return null;
}

// === ГЛОБАЛЬНАЯ БАЗА ПОЛЬЗОВАТЕЛЬСКИХ КНОПОК ===
let globalButtons = [];

function loadGlobalButtons() {
    try {
        const stored = localStorage.getItem("creatorhub_global_buttons");
        if (stored) {
            globalButtons = JSON.parse(stored);
        } else {
            globalButtons = [];
            saveGlobalButtons();
        }

        // Ensure system button for YouTube Studio exists
        // Ensure system buttons for Whiteboard and YouTube Studio exist
        if (!globalButtons.some(b => b.id === "gb_whiteboard")) {
            globalButtons.push({
                id: "gb_whiteboard",
                name: "Доска",
                isSystem: true
            });
            saveGlobalButtons();
        }
        if (!globalButtons.some(b => b.id === "gb_youtube_studio")) {
            globalButtons.push({
                id: "gb_youtube_studio",
                name: "YouTube Studio",
                isSystem: true
            });
            saveGlobalButtons();
        }

        // Self-healing: recover any missing global buttons referenced in videos
        recoverMissingGlobalButtons();

    } catch (e) {
        console.error("Error loading global buttons", e);
    }
}

function recoverMissingGlobalButtons() {
    let changed = false;
    if (Array.isArray(videos)) {
        videos.forEach(v => {
            if (v.buttons && Array.isArray(v.buttons)) {
                v.buttons.forEach(vb => {
                    const exists = globalButtons.some(gb => gb.id === vb.buttonId);
                    if (!exists) {
                        let name = "Кнопка";
                        if (vb.buttonId === "gb_notion") name = "Notion";
                        else if (vb.buttonId === "gb_board") name = "Доска";
                        else if (vb.buttonId === "gb_script") name = "Сценарий";
                        else if (vb.buttonId === "gb_figma") name = "Figma";
                        else {
                            const cleanId = vb.buttonId.replace("gb_", "");
                            name = cleanId.charAt(0).toUpperCase() + cleanId.slice(1);
                        }
                        globalButtons.push({
                            id: vb.buttonId,
                            name: name
                        });
                        changed = true;
                    }
                });
            }
        });
    }
    if (changed) {
        saveGlobalButtons();
    }
}

function saveGlobalButtons() {
    try {
        localStorage.setItem("creatorhub_global_buttons", JSON.stringify(globalButtons));
        if (currentUid && db) {
            updateDoc(doc(db, "users", currentUid), {
                globalButtons: globalButtons
            }).catch(err => {
                console.error("Error saving global buttons to Firestore:", err);
            });
        }
    } catch (e) {
        console.error("Error saving global buttons", e);
    }
}

// Migration logic for legacy videos (Notion and Board)
function migrateVideosData(videosList) {
    if (!videosList) return;
    loadGlobalButtons(); // Ensure global buttons are loaded
    let migratedAny = false;
    let globalButtonsChanged = false;

    videosList.forEach((video) => {
        if (!video.buttons) {
            video.buttons = [];
            let changed = false;

            if (video.notionLink && video.notionLink.trim() !== "") {
                let notionBtn = globalButtons.find(b => b.name.toLowerCase() === "notion" || b.id === "gb_notion");
                if (!notionBtn) {
                    notionBtn = { id: "gb_notion", name: "Notion" };
                    globalButtons.push(notionBtn);
                    globalButtonsChanged = true;
                }
                video.buttons.push({ buttonId: notionBtn.id, url: video.notionLink });
                changed = true;
            }

            if (video.boardLink && video.boardLink.trim() !== "") {
                let boardBtn = globalButtons.find(b => b.name.toLowerCase() === "доска" || b.id === "gb_board");
                if (!boardBtn) {
                    boardBtn = { id: "gb_board", name: "Доска" };
                    globalButtons.push(boardBtn);
                    globalButtonsChanged = true;
                }
                video.buttons.push({ buttonId: boardBtn.id, url: video.boardLink });
                changed = true;
            }

            if (changed) {
                migratedAny = true;
                if (currentUid) {
                    try {
                        updateDoc(doc(db, "users", currentUid, "videos", video.id), {
                            buttons: video.buttons
                        });
                    } catch (err) {
                        console.error("Migration Firestore error for video " + video.id, err);
                    }
                }
            }
        }
    });

    if (globalButtonsChanged) {
        saveGlobalButtons();
    }

    if (migratedAny && !currentUid) {
        localStorage.setItem("local_videos", JSON.stringify(videosList));
    }
}


// Render dynamic buttons for the selected video inside Unified Buttons Modal (Right Column)
function renderSelectedVideoButtons() {
    if (!selectedVideoButtonsContainer) return;

    if (!selectedVideo) {
        selectedVideoButtonsContainer.innerHTML = `
            <div style="text-align: center; padding: 48px 16px; color: var(--ch-text-gray); font-size: 0.88rem;">
                <p style="margin: 0;">Выберите видео, чтобы настроить кнопки</p>
            </div>
        `;
        return;
    }

    // Guard: if user is currently typing in one of these inputs, do not re-render and lose focus
    const activeEl = document.activeElement;
    if (activeEl && activeEl.classList.contains("video-modal-button-url-input") && selectedVideoButtonsContainer.contains(activeEl)) {
        const row = activeEl.closest(".video-modal-button-item");
        if (row && selectedVideo && selectedVideo.buttons) {
            const buttonId = row.dataset.buttonId;
            const currentVidBtn = selectedVideo.buttons.find(b => b.buttonId === buttonId);
            if (currentVidBtn) {
                currentVidBtn.url = activeEl.value;
            }
        }
        return;
    }

    selectedVideoButtonsContainer.innerHTML = "";

    if (!selectedVideo.buttons) {
        selectedVideo.buttons = [];
    }

    const validVideoButtons = selectedVideo.buttons.filter(vidBtn => {
        return globalButtons.some(b => b.id === vidBtn.buttonId);
    });

    if (validVideoButtons.length === 0) {
        selectedVideoButtonsContainer.innerHTML = `
            <div style="text-align: center; padding: 48px 16px; color: var(--ch-text-gray); font-size: 0.88rem; border: 1.5px dashed var(--ch-border); border-radius: 12px; margin-top: 4px;">
                <p style="margin: 0 0 6px 0; font-weight: 600; color: var(--ch-text-dark);">Нет добавленных кнопок</p>
                <p style="margin: 0; font-size: 0.82rem; opacity: 0.85;">Нажмите «+» в базе кнопок слева, чтобы привязать кнопку к этому видео</p>
            </div>
        `;
        return;
    }

    validVideoButtons.forEach(vidBtn => {
        const globalBtn = globalButtons.find(b => b.id === vidBtn.buttonId);
        if (!globalBtn) return;

        const row = document.createElement("div");
        row.className = "video-modal-button-item";
        row.dataset.buttonId = vidBtn.buttonId;

        const iconHtml = getButtonIconHtml(globalBtn);

        if (vidBtn.buttonId === "gb_whiteboard") {
            row.innerHTML = `
                <div style="display: flex; align-items: center; gap: 10px; min-width: 90px; max-width: 140px; flex-shrink: 0;">
                    <div class="video-modal-button-icon-box">
                        ${iconHtml}
                    </div>
                    <span style="font-size: 0.9rem; font-weight: 600; color: var(--ch-text-dark); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(globalBtn.name)}">
                        ${escapeHtml(globalBtn.name)}
                    </span>
                </div>
                <div class="video-modal-button-badge">
                    Интерактивная доска привязана к видео
                </div>
                <button class="video-modal-button-remove-btn" type="button" title="Убрать из видео">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>
            `;
        } else {
            row.innerHTML = `
                <div style="display: flex; align-items: center; gap: 10px; min-width: 90px; max-width: 140px; flex-shrink: 0;">
                    <div class="video-modal-button-icon-box">
                        ${iconHtml}
                    </div>
                    <span style="font-size: 0.9rem; font-weight: 600; color: var(--ch-text-dark); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(globalBtn.name)}">
                        ${escapeHtml(globalBtn.name)}
                    </span>
                </div>
                <input type="text" class="video-modal-button-url-input" placeholder="https://..." value="${escapeHtml(vidBtn.url || '')}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true">
                <button class="video-modal-button-remove-btn" type="button" title="Убрать из видео">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>
            `;

            const urlInput = row.querySelector(".video-modal-button-url-input");
            if (urlInput) {
                urlInput.addEventListener("input", (e) => {
                    if (selectedVideo && selectedVideo.buttons) {
                        const currentVidBtn = selectedVideo.buttons.find(b => b.buttonId === vidBtn.buttonId);
                        if (currentVidBtn) {
                            currentVidBtn.url = e.target.value.trim();
                        }
                        saveVideoData("buttons", selectedVideo.buttons);
                    }
                    updateNotionButtonState();
                });
            }
        }

        const removeBtn = row.querySelector(".video-modal-button-remove-btn");
        if (removeBtn) {
            removeBtn.addEventListener("click", () => {
                if (!selectedVideo || !selectedVideo.buttons) return;
                selectedVideo.buttons = selectedVideo.buttons.filter(b => b.buttonId !== vidBtn.buttonId);
                saveVideoData("buttons", selectedVideo.buttons);
                renderSelectedVideoButtons();
                renderGlobalButtonsList();
                updateNotionButtonState();
            });
        }

        selectedVideoButtonsContainer.appendChild(row);
    });
}

// Setup Event Listeners for Unified Buttons Modal
const openGlobalButtonsModalHandler = () => {
    loadGlobalButtons();
    renderGlobalButtonsList();
    renderSelectedVideoButtons();
    if (globalButtonsModal) globalButtonsModal.style.display = "flex";
};
if (btnOpenGlobalButtons) {
    btnOpenGlobalButtons.addEventListener("click", openGlobalButtonsModalHandler);
}
if (btnOpenGlobalButtonsHeader) {
    btnOpenGlobalButtonsHeader.addEventListener("click", openGlobalButtonsModalHandler);
}

if (globalButtonsModal) {
    globalButtonsModal.addEventListener("click", (e) => {
        if (e.target === globalButtonsModal) closeGlobalButtonsModal();
    });
}

const closeGlobalButtonsModal = () => {
    if (globalButtonsModal) globalButtonsModal.style.display = "none";
    const dropdown = document.getElementById("globalButtonActionsDropdown");
    if (dropdown) dropdown.style.display = "none";
};
if (btnGlobalButtonsCloseX) btnGlobalButtonsCloseX.addEventListener("click", closeGlobalButtonsModal);
if (btnGlobalButtonsClose) btnGlobalButtonsClose.addEventListener("click", closeGlobalButtonsModal);

// Модальное окно свойств видео
const openVideoPropertiesModalHandler = () => {
    if (!selectedVideo) return;
    // Обновляем значения полей
    if (settingVideoLink && document.activeElement !== settingVideoLink) {
        settingVideoLink.value = selectedVideo.videoLink || "";
    }
    const settingVideoChannel = document.getElementById("settingVideoChannel");
    if (settingVideoChannel) {
        settingVideoChannel.innerHTML = "";
        const defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "Без канала";
        settingVideoChannel.appendChild(defaultOpt);
        if (channels && channels.length > 0) {
            channels.forEach(ch => {
                const opt = document.createElement("option");
                opt.value = ch.id;
                opt.textContent = ch.name;
                settingVideoChannel.appendChild(opt);
            });
        }
        settingVideoChannel.value = selectedVideo.channelId || "";
    }
    const pubDateFormatted = formatDateToRussian(selectedVideo.publishDate);
    if (dueDateBtnText) {
        dueDateBtnText.textContent = pubDateFormatted !== "не запланировано" ? pubDateFormatted : "Выбрать дату";
    }
    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.style.display = selectedVideo.publishDate ? "flex" : "none";
    }
    if (videoPropertiesModal) videoPropertiesModal.style.display = "flex";
};

const closeVideoPropertiesModal = () => {
    if (videoPropertiesModal) videoPropertiesModal.style.display = "none";
    if (dueDateDropdown) dueDateDropdown.style.display = "none";
};

if (btnOpenVideoPropertiesModal) {
    btnOpenVideoPropertiesModal.addEventListener("click", openVideoPropertiesModalHandler);
}
if (btnVideoPropertiesCloseX) {
    btnVideoPropertiesCloseX.addEventListener("click", closeVideoPropertiesModal);
}
if (btnVideoPropertiesDone) {
    btnVideoPropertiesDone.addEventListener("click", closeVideoPropertiesModal);
}
if (videoPropertiesModal) {
    videoPropertiesModal.addEventListener("click", (e) => {
        if (e.target === videoPropertiesModal) {
            closeVideoPropertiesModal();
        }
    });
}

if (btnCreateGlobalButton) {
    btnCreateGlobalButton.addEventListener("click", () => {
        const createRow = document.getElementById("createGlobalButtonRow");
        if (createRow) {
            createRow.style.display = "flex";
            const input = createRow.querySelector("#inputNewGlobalButtonName");
            if (input) input.focus();
        }
    });
}

// Helper to resize image to max dimension (e.g. 256x256) using an off-screen canvas
function resizeImageToMaxDimension(file, maxDimension = 256) {
    return new Promise((resolve, reject) => {
        if (!file || !file.type.startsWith("image/")) {
            return reject(new Error("Файл не является изображением"));
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Ошибка чтения файла"));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error("Ошибка декодирования изображения"));
            img.onload = () => {
                let width = img.width;
                let height = img.height;
                if (width > maxDimension || height > maxDimension) {
                    if (width > height) {
                        height = Math.round((height * maxDimension) / width);
                        width = maxDimension;
                    } else {
                        width = Math.round((width * maxDimension) / height);
                        height = maxDimension;
                    }
                }
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, width);
                canvas.height = Math.max(1, height);
                const ctx = canvas.getContext("2d");
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/png"));
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

// Get icon HTML for a button: uploaded icon or first letter on solid black background
function getButtonIconHtml(btn) {
    if (btn && btn.iconUrl) {
        return `<img src="${escapeHtml(btn.iconUrl)}" alt="" class="video-grid-btn-icon-img" onerror="this.style.display='none'">`;
    }
    if (btn && btn.id === "gb_whiteboard") {
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color: var(--ch-purple, #3770b1); flex-shrink: 0;">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <line x1="3" y1="9" x2="21" y2="9"></line>
            <line x1="9" y1="21" x2="9" y2="9"></line>
        </svg>`;
    }
    const name = (btn && btn.name ? btn.name.trim() : "").trim();
    const firstChar = name ? Array.from(name)[0].toUpperCase() : "";
    return `<span class="video-btn-letter-stub">${escapeHtml(firstChar)}</span>`;
}

// Modal for choosing/uploading button icon (identical UI to thumbnail modal with tabs "Из файла" / "По ссылке")
function openButtonIconModal({ currentIconUrl, title = "Иконка кнопки", onSelect, onDelete }) {
    const overlay = document.createElement('div');
    overlay.className = 'custom-confirm-overlay';
    overlay.style.zIndex = '10005';

    // Collect all existing uploaded icons from database and videos
    const existingIcons = [];
    const seenUrls = new Set();
    const collectBtnIcon = (name, iconUrl) => {
        if (!iconUrl || typeof iconUrl !== "string") return;
        const cleanUrl = iconUrl.trim();
        if (!cleanUrl) return;
        if (!seenUrls.has(cleanUrl)) {
            seenUrls.add(cleanUrl);
            existingIcons.push({ url: cleanUrl, name: name || "Иконка" });
        }
    };

    if (Array.isArray(globalButtons)) {
        globalButtons.forEach(b => collectBtnIcon(b.name, b.iconUrl));
    }
    if (Array.isArray(videos)) {
        videos.forEach(v => {
            if (Array.isArray(v.buttons)) {
                v.buttons.forEach(vb => collectBtnIcon(vb.name, vb.iconUrl));
            }
        });
    }

    const existingIconsHtml = existingIcons.length > 0 ? `
        <div class="existing-icons-section">
            <div class="existing-icons-title">Использовать уже загруженную иконку:</div>
            <div class="existing-icons-grid">
                ${existingIcons.map(item => `
                    <button type="button" class="existing-icon-btn ${currentIconUrl === item.url ? 'is-active' : ''}" data-url="${escapeHtml(item.url)}" title="${escapeHtml(item.name)}">
                        <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.name)}">
                    </button>
                `).join('')}
            </div>
        </div>
    ` : '';

    overlay.innerHTML = `
        <div class="confirm-box thumbnail-confirm-box button-icon-confirm-box" style="padding: 24px;">
            <div class="confirm-title" style="font-size: 18px; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>
                ${escapeHtml(title)}
            </div>
            
            <div class="modal-tabs" style="flex-shrink: 0;">
                <button class="modal-tab active" data-tab="file">Из файла</button>
                <button class="modal-tab" data-tab="url">По ссылке</button>
            </div>

            <!-- Вкладка: Из файла -->
            <div id="tab-content-file" class="tab-content-pane">
                <div class="confirm-message" style="margin-bottom: 14px; font-size: 13px; opacity: 0.85; line-height: 1.4;">
                    Загрузите изображение, вставьте из буфера обмена (Ctrl + V) или перетащите файл в область ниже.
                </div>

                <div id="icon-dropzone" class="icon-dropzone" style="margin-bottom: 14px;">
                    <div class="dropzone-preview" style="max-width: 100%; display: flex; align-items: center; justify-content: center;">
                        <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-upload-icon lucide-upload" style="opacity: 0.6; color: var(--ch-text-gray);"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>
                    </div>
                    <div class="dropzone-text" style="font-size: 13px; font-weight: 500; margin-top: 8px;">
                        Кликните для выбора файла или перетащите его сюда
                    </div>
                </div>
            </div>

            <!-- Вкладка: По ссылке -->
            <div id="tab-content-url" class="tab-content-pane" style="display: none;">
                <div class="confirm-message" style="margin-bottom: 14px; font-size: 13px; opacity: 0.85; line-height: 1.4;">
                    Вставьте прямую ссылку на изображение в поле ниже.
                </div>
                
                <input type="text" id="modal-url-input" class="video-title-input" placeholder="https://site.com/image.png" autocomplete="off" style="width: 100%; margin-bottom: 16px; box-sizing: border-box; padding: 10px; border-radius: 8px; border: 1px solid var(--ch-border); background: var(--ch-bg); color: var(--ch-text-dark);">
            </div>

            <!-- Скрытый инпут для выбора файла -->
            <input type="file" id="modalButtonIconFileInput" accept="image/*" style="display: none;">

            <!-- Ранее загруженные иконки (быстрый выбор) -->
            ${existingIconsHtml}

            <!-- Общие действия -->
            <div style="display: flex; flex-direction: column; gap: 8px; margin-top: auto; flex-shrink: 0;">
                <button class="confirm-btn-primary" id="btn-select-file" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Выбрать файл...</button>
                <button class="confirm-btn-primary" id="btn-load-link" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%; display: none;">Сохранить</button>
                
                ${currentIconUrl ?
            `<button class="confirm-btn-delete" id="btn-delete-icon" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Удалить картинку</button>` :
            ''
        }
                
                <button class="confirm-btn-secondary" id="btn-close-icon-modal" style="margin: 0; padding: 10px; border-radius: 8px; width: 100%;">Отмена</button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    const dropzone = overlay.querySelector('#icon-dropzone');
    const fileInput = overlay.querySelector('#modalButtonIconFileInput');
    const selectFileBtn = overlay.querySelector('#btn-select-file');
    const deleteIconBtn = overlay.querySelector('#btn-delete-icon');
    const closeBtn = overlay.querySelector('#btn-close-icon-modal');

    const tabBtns = overlay.querySelectorAll('.modal-tab');
    const tabPanes = overlay.querySelectorAll('.tab-content-pane');
    const urlInput = overlay.querySelector('#modal-url-input');
    const loadLinkBtn = overlay.querySelector('#btn-load-link');

    // Переключение вкладок
    tabBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const targetTab = btn.dataset.tab;
            tabPanes.forEach(pane => pane.style.display = 'none');
            overlay.querySelector(`#tab-content-${targetTab}`).style.display = 'flex';

            if (targetTab === 'file') {
                selectFileBtn.style.display = 'block';
                loadLinkBtn.style.display = 'none';
            } else if (targetTab === 'url') {
                selectFileBtn.style.display = 'none';
                loadLinkBtn.style.display = 'block';
                if (urlInput) {
                    setTimeout(() => urlInput.focus(), 100);
                }
            }
        });
    });

    // 1. Paste handler (Ctrl + V)
    async function handlePaste(e) {
        const items = (e.clipboardData || e.originalEvent.clipboardData).items;
        for (const item of items) {
            if (item.type.indexOf("image") === 0) {
                const file = item.getAsFile();
                await processAndUploadFile(file);
                break;
            }
        }
    }
    document.addEventListener('paste', handlePaste);

    // 2. Drag & Drop handler
    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '#1070e5';
        dropzone.style.background = 'rgba(16, 112, 229, 0.05)';
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.style.borderColor = '';
        dropzone.style.background = '';
    });

    dropzone.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropzone.style.borderColor = '';
        dropzone.style.background = '';
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) {
            await processAndUploadFile(file);
        }
    });

    // 3. Selection
    dropzone.addEventListener('click', () => fileInput.click());
    selectFileBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (file) await processAndUploadFile(file);
    });

    // 3.5. Existing Icon Quick Selection
    overlay.querySelectorAll('.existing-icon-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const url = btn.dataset.url;
            if (url && onSelect) {
                await onSelect(url);
                cleanup();
            }
        });
    });

    // 4. Link Upload
    loadLinkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const urlVal = urlInput.value.trim();
        if (!urlVal) return;

        try {
            setLoadingState(true);
            const proxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(urlVal)}`;
            const img = new Image();
            img.crossOrigin = "anonymous";

            const handleImgLoaded = async (loadedImg) => {
                const maxDim = 256;
                let width = loadedImg.width;
                let height = loadedImg.height;
                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, width);
                canvas.height = Math.max(1, height);
                const ctx = canvas.getContext("2d");
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";
                ctx.drawImage(loadedImg, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL("image/png");
                try {
                    const hostedUrl = await uploadToImgBB(dataUrl);
                    if (onSelect) await onSelect(hostedUrl);
                    cleanup();
                } catch (e) {
                    console.error(e);
                    alert("Не удалось сохранить изображение.");
                    setLoadingState(false);
                }
            };

            img.onload = () => handleImgLoaded(img);
            img.onerror = () => {
                const directImg = new Image();
                directImg.crossOrigin = "anonymous";
                directImg.onload = () => handleImgLoaded(directImg);
                directImg.onerror = () => {
                    alert("Не удалось загрузить изображение по указанной ссылке.");
                    setLoadingState(false);
                };
                directImg.src = urlVal;
            };

            img.src = proxyUrl;
        } catch (err) {
            console.error(err);
            alert("Ошибка загрузки.");
            setLoadingState(false);
        }
    });

    function setLoadingState(loading) {
        const tabsContainer = overlay.querySelector('.modal-tabs');
        const existingIconsSec = overlay.querySelector('.existing-icons-section');
        if (loading) {
            loadLinkBtn.disabled = true;
            loadLinkBtn.innerText = 'Загрузка...';
            selectFileBtn.disabled = true;
            selectFileBtn.innerText = 'Загрузка...';
            if (tabsContainer) {
                tabsContainer.style.pointerEvents = 'none';
                tabsContainer.style.opacity = '0.5';
            }
            if (existingIconsSec) {
                existingIconsSec.style.pointerEvents = 'none';
                existingIconsSec.style.opacity = '0.5';
            }
            if (deleteIconBtn) deleteIconBtn.style.display = 'none';
            dropzone.style.pointerEvents = 'none';

            dropzone.querySelector('.dropzone-preview').innerHTML = `
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" style="animation: spin 1s linear infinite;">
                    <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" stroke-dasharray="32" stroke-dashoffset="8" fill="none" opacity="0.3"></circle>
                    <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" stroke-width="3" stroke-linecap="round"></path>
                </svg>
            `;
            dropzone.querySelector('.dropzone-text').innerText = 'Загрузка и сжатие...';
        } else {
            loadLinkBtn.disabled = false;
            loadLinkBtn.innerText = 'Сохранить';
            selectFileBtn.disabled = false;
            selectFileBtn.innerText = 'Выбрать файл...';
            if (tabsContainer) {
                tabsContainer.style.pointerEvents = 'auto';
                tabsContainer.style.opacity = '1';
            }
            if (existingIconsSec) {
                existingIconsSec.style.pointerEvents = 'auto';
                existingIconsSec.style.opacity = '1';
            }
            if (deleteIconBtn) deleteIconBtn.style.display = 'block';
            dropzone.style.pointerEvents = 'auto';

            dropzone.querySelector('.dropzone-preview').innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-upload-icon lucide-upload" style="opacity: 0.6; color: var(--ch-text-gray);"><path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>`;
            dropzone.querySelector('.dropzone-text').innerText = 'Кликните для выбора файла или перетащите его сюда';
        }
    }

    function cleanup() {
        overlay.remove();
        document.removeEventListener('paste', handlePaste);
    }

    // 5. Delete Cover
    if (deleteIconBtn) {
        deleteIconBtn.addEventListener('click', async () => {
            if (onDelete) await onDelete();
            cleanup();
        });
    }

    // 6. Cancel / Close
    closeBtn.addEventListener('click', cleanup);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            cleanup();
        }
    });

    // Upload & Process File
    async function processAndUploadFile(file) {
        setLoadingState(true);
        try {
            const compressed = await resizeImageToMaxDimension(file, 256);
            const hostedUrl = await uploadToImgBB(compressed);
            if (onSelect) await onSelect(hostedUrl);
            cleanup();
        } catch (err) {
            console.error(err);
            alert("Не удалось загрузить изображение.");
            setLoadingState(false);
        }
    }
}

// Открытие меню действий кнопки в базе
let activeGlobalButtonAnchor = null;

function openGlobalButtonActionsMenu(btn, anchorEl, actions) {
    const dropdown = document.getElementById("globalButtonActionsDropdown");
    if (!dropdown) return;

    if (dropdown.style.display === "flex" && activeGlobalButtonAnchor === anchorEl) {
        dropdown.style.display = "none";
        activeGlobalButtonAnchor = null;
        return;
    }
    activeGlobalButtonAnchor = anchorEl;

    dropdown.innerHTML = "";

    const isSystem = btn.id === "gb_youtube_studio" || btn.id === "gb_whiteboard" || Boolean(btn.isSystem);

    // 1. Изменить иконку
    const itemUpload = document.createElement("button");
    itemUpload.type = "button";
    itemUpload.className = "dropdown-item";
    itemUpload.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <circle cx="8.5" cy="8.5" r="1.5"></circle>
            <polyline points="21 15 16 10 5 21"></polyline>
        </svg>
        <span>Изменить иконку</span>
    `;
    itemUpload.addEventListener("click", () => {
        dropdown.style.display = "none";
        activeGlobalButtonAnchor = null;
        if (actions.triggerUpload) actions.triggerUpload();
    });
    dropdown.appendChild(itemUpload);

    // 2. Сбросить иконку (если загружена кастомная)
    if (btn.iconUrl) {
        const itemReset = document.createElement("button");
        itemReset.type = "button";
        itemReset.className = "dropdown-item";
        itemReset.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
            <span>Сбросить иконку</span>
        `;
        itemReset.addEventListener("click", () => {
            dropdown.style.display = "none";
            activeGlobalButtonAnchor = null;
            if (actions.onResetIcon) actions.onResetIcon();
        });
        dropdown.appendChild(itemReset);
    }

    // 3. Действия для пользовательских кнопок
    if (!isSystem) {
        const divider = document.createElement("div");
        divider.className = "dropdown-divider";
        divider.style.height = "1px";
        divider.style.background = "var(--ch-border)";
        divider.style.margin = "4px 0";
        dropdown.appendChild(divider);

        const itemRename = document.createElement("button");
        itemRename.type = "button";
        itemRename.className = "dropdown-item";
        itemRename.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
            </svg>
            <span>Переименовать</span>
        `;
        itemRename.addEventListener("click", () => {
            dropdown.style.display = "none";
            activeGlobalButtonAnchor = null;
            if (actions.onRename) actions.onRename();
        });
        dropdown.appendChild(itemRename);

        const itemDelete = document.createElement("button");
        itemDelete.type = "button";
        itemDelete.className = "dropdown-item btn-delete";
        itemDelete.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
            <span>Удалить</span>
        `;
        itemDelete.addEventListener("click", () => {
            dropdown.style.display = "none";
            activeGlobalButtonAnchor = null;
            if (actions.onDelete) actions.onDelete();
        });
        dropdown.appendChild(itemDelete);
    }

    const rect = anchorEl.getBoundingClientRect();
    dropdown.style.display = "flex";
    dropdown.style.position = "fixed";
    const menuWidth = 175;
    dropdown.style.top = `${rect.bottom + 4}px`;
    dropdown.style.left = `${Math.max(10, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 10))}px`;
}

// Закрытие меню действий кнопки при клике вне меню
document.addEventListener("click", (e) => {
    const dropdown = document.getElementById("globalButtonActionsDropdown");
    if (dropdown && !e.target.closest(".btn-global-btn-more") && !dropdown.contains(e.target)) {
        dropdown.style.display = "none";
        activeGlobalButtonAnchor = null;
    }
});

if (globalButtonsListContainer) {
    globalButtonsListContainer.addEventListener("scroll", () => {
        const dropdown = document.getElementById("globalButtonActionsDropdown");
        if (dropdown) dropdown.style.display = "none";
        activeGlobalButtonAnchor = null;
    }, { passive: true });
}

// Render Global Buttons list inside the database manager modal
function renderGlobalButtonsList() {
    if (!globalButtonsListContainer) return;
    globalButtonsListContainer.innerHTML = "";

    // Add Creation Row first (hidden by default)
    const createRow = document.createElement("div");
    createRow.id = "createGlobalButtonRow";
    createRow.style.display = "none";
    createRow.style.flexDirection = "column";
    createRow.style.padding = "12px 14px";
    createRow.style.borderBottom = "1px solid var(--ch-border)";
    createRow.style.gap = "10px";
    createRow.style.background = "var(--ch-bg)";
    createRow.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px; width: 100%;">
            <div class="global-btn-icon-box" id="newButtonIconBox" title="Выбрать иконку">
                <div class="global-btn-icon-preview" id="newButtonIconPreview">
                    <span class="video-btn-letter-stub">+</span>
                </div>
                <div class="global-btn-icon-hover-overlay" title="Выбрать иконку">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
                </div>
            </div>
            <input type="text" id="inputNewGlobalButtonName" placeholder="Название кнопки" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" style="flex: 1; min-width: 0; border: 1px solid var(--ch-border); border-radius: 8px; padding: 7px 12px; font-family: inherit; font-size: 0.9rem; background: var(--ch-card-bg); color: var(--ch-text-dark); outline: none;">
        </div>
        <div style="display: flex; justify-content: flex-end; align-items: center; gap: 8px; width: 100%;">
            <button id="btnCancelNewGlobalButton" type="button" style="background: none; border: 1px solid var(--ch-border); color: var(--ch-text-dark); border-radius: 6px; padding: 5px 12px; font-size: 0.84rem; font-weight: 500; cursor: pointer; transition: all 0.15s;">Отмена</button>
            <button id="btnSaveNewGlobalButton" type="button" style="background: var(--ch-purple); color: white; border: none; border-radius: 6px; padding: 5px 14px; font-size: 0.84rem; font-weight: 500; cursor: pointer; transition: all 0.15s;">Сохранить</button>
        </div>
    `;

    let newButtonUploadedIconUrl = null;
    const newIconBox = createRow.querySelector("#newButtonIconBox");
    const newIconPreview = createRow.querySelector("#newButtonIconPreview");
    const newNameInput = createRow.querySelector("#inputNewGlobalButtonName");
    const saveNewBtn = createRow.querySelector("#btnSaveNewGlobalButton");
    const cancelNewBtn = createRow.querySelector("#btnCancelNewGlobalButton");

    newIconBox.addEventListener("click", () => {
        openButtonIconModal({
            currentIconUrl: newButtonUploadedIconUrl,
            title: "Иконка кнопки",
            onSelect: (url) => {
                newButtonUploadedIconUrl = url;
                newIconPreview.innerHTML = `<img src="${url}" alt="">`;
            },
            onDelete: () => {
                newButtonUploadedIconUrl = null;
                newIconPreview.innerHTML = `<span class="video-btn-letter-stub">+</span>`;
            }
        });
    });

    const saveAction = () => {
        const nameVal = newNameInput.value.trim();
        if (!nameVal) return;

        if (nameVal.toLowerCase() === "youtube studio" || globalButtons.some(b => b.name.toLowerCase() === nameVal.toLowerCase())) {
            alert("Кнопка с таким названием уже существует!");
            return;
        }

        const newBtn = {
            id: "gb_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9),
            name: nameVal
        };
        if (newButtonUploadedIconUrl) {
            newBtn.iconUrl = newButtonUploadedIconUrl;
        }

        globalButtons.push(newBtn);
        saveGlobalButtons();
        renderGlobalButtonsList();
        renderSelectedVideoButtons();
        updateNotionButtonState();
    };

    saveNewBtn.addEventListener("click", saveAction);
    newNameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") saveAction();
    });

    cancelNewBtn.addEventListener("click", () => {
        createRow.style.display = "none";
        newNameInput.value = "";
        newButtonUploadedIconUrl = null;
        newIconPreview.innerHTML = `<span class="video-btn-letter-stub">+</span>`;
    });

    globalButtonsListContainer.appendChild(createRow);

    // Ensure YouTube Studio system button exists
    // Ensure Whiteboard and YouTube Studio system buttons exist
    if (!globalButtons.some(b => b.id === "gb_whiteboard")) {
        globalButtons.push({
            id: "gb_whiteboard",
            name: "Доска",
            isSystem: true
        });
        saveGlobalButtons();
    }
    if (!globalButtons.some(b => b.id === "gb_youtube_studio")) {
        globalButtons.push({
            id: "gb_youtube_studio",
            name: "YouTube Studio",
            isSystem: true
        });
        saveGlobalButtons();
    }

    // Always sort user-created buttons first, and system buttons at the very bottom
    const sortedButtons = [
        ...globalButtons.filter(b => b.id !== "gb_whiteboard" && b.id !== "gb_youtube_studio"),
        ...globalButtons.filter(b => b.id === "gb_whiteboard"),
        ...globalButtons.filter(b => b.id === "gb_youtube_studio")
    ];

    sortedButtons.forEach(btn => {
        const isSystem = btn.id === "gb_youtube_studio" || btn.id === "gb_whiteboard" || Boolean(btn.isSystem);
        const isAdded = Boolean(selectedVideo && selectedVideo.buttons && selectedVideo.buttons.some(vb => vb.buttonId === btn.id));
        let countText = "";
        if (btn.id === "gb_youtube_studio") {
            const count = videos.filter(v => v.videoLink && getYouTubeId(v.videoLink)).length;
            countText = `Системная кнопка • видео с YouTube: ${count}`;
        } else if (btn.id === "gb_whiteboard") {
            const count = videos.reduce((acc, v) => {
                if (v.buttons && v.buttons.some(vb => vb.buttonId === "gb_whiteboard")) {
                    return acc + 1;
                }
                return acc;
            }, 0);
            countText = `Системная кнопка • используется в ${count} видео`;
        } else {
            const count = videos.reduce((acc, v) => {
                if (v.buttons && v.buttons.some(vb => vb.buttonId === btn.id)) {
                    return acc + 1;
                }
                return acc;
            }, 0);
            countText = `использовано в ${count} видео`;
        }

        const item = document.createElement("div");
        item.className = "global-button-item";
        item.dataset.id = btn.id;

        item.innerHTML = `
            <div class="button-item-view-mode" style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 10px;">
                <div style="display: flex; align-items: center; gap: 10px; flex-grow: 1; min-width: 0;">
                    <div class="global-btn-icon-box" style="cursor: default;">
                        <div class="global-btn-icon-preview">
                            ${getButtonIconHtml(btn)}
                        </div>
                    </div>
                    <div style="flex-grow: 1; min-width: 0;">
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <span class="button-item-name" style="font-size: 0.92rem; color: var(--ch-text-dark); font-weight: 600; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                                ${escapeHtml(btn.name)}
                            </span>
                            ${isSystem ? `<span style="font-size: 0.68rem; font-weight: 600; text-transform: uppercase; background: rgba(99, 102, 241, 0.1); color: var(--ch-purple); padding: 2px 6px; border-radius: 4px; letter-spacing: 0.3px;">Авто</span>` : ''}
                        </div>
                        <span style="font-size: 0.78rem; color: var(--ch-text-gray); font-weight: 400; display: block;">
                            ${countText}
                        </span>
                    </div>
                </div>
                <div style="display: flex; gap: 4px; align-items: center; flex-shrink: 0;">
                    <button class="btn-global-btn-more" type="button" title="Действия">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="1.5"></circle>
                            <circle cx="12" cy="5" r="1.5"></circle>
                            <circle cx="12" cy="19" r="1.5"></circle>
                        </svg>
                    </button>
                    ${btn.id !== "gb_youtube_studio" ? `
                    <button class="btn-global-btn-toggle ${isAdded ? 'is-added' : ''}" type="button" title="${isAdded ? 'Убрать из этого видео' : 'Добавить в это видео'}">
                        ${isAdded ? `
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        ` : `
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                                <line x1="12" y1="5" x2="12" y2="19"></line>
                                <line x1="5" y1="12" x2="19" y2="12"></line>
                            </svg>
                        `}
                    </button>
                    ` : ''}
                </div>
            </div>
            ${!isSystem ? `
            <div class="button-item-edit-mode" style="display: none; flex-direction: column; gap: 8px; width: 100%; padding: 4px 0;">
                <input type="text" class="input-edit-global-button-name" value="${escapeHtml(btn.name)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" style="width: 100%; box-sizing: border-box; border: 1px solid var(--ch-border); border-radius: 8px; padding: 7px 12px; font-family: inherit; font-size: 0.9rem; background: var(--ch-bg); color: var(--ch-text-dark); outline: none;">
                <div style="display: flex; justify-content: flex-end; align-items: center; gap: 8px; width: 100%;">
                    <button class="btn-cancel-edit-global-button" style="background: none; border: 1px solid var(--ch-border); color: var(--ch-text-dark); border-radius: 6px; padding: 5px 12px; font-size: 0.84rem; cursor: pointer;">Отмена</button>
                    <button class="btn-save-edit-global-button" style="background: var(--ch-purple); color: white; border: none; border-radius: 6px; padding: 5px 14px; font-size: 0.84rem; font-weight: 500; cursor: pointer;">Сохранить</button>
                </div>
            </div>
            ` : ""}
        `;

        const viewModeDiv = item.querySelector(".button-item-view-mode");
        const editModeDiv = item.querySelector(".button-item-edit-mode");
        const editInput = item.querySelector(".input-edit-global-button-name");
        const moreBtn = item.querySelector(".btn-global-btn-more");
        const toggleBtn = item.querySelector(".btn-global-btn-toggle");

        if (toggleBtn) {
            toggleBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (!selectedVideo) {
                    alert("Сначала выберите видео");
                    return;
                }
                if (!selectedVideo.buttons) selectedVideo.buttons = [];

                const idx = selectedVideo.buttons.findIndex(vb => vb.buttonId === btn.id);
                if (idx !== -1) {
                    selectedVideo.buttons.splice(idx, 1);
                } else {
                    selectedVideo.buttons.push({
                        buttonId: btn.id,
                        url: ""
                    });
                    if (btn.id === "gb_whiteboard") {
                        await getOrCreateVideoWhiteboard(selectedVideo.id);
                    }
                }

                saveVideoData("buttons", selectedVideo.buttons);
                renderGlobalButtonsList();
                renderSelectedVideoButtons();
                updateNotionButtonState();
            });
        }

        const triggerUpload = () => {
            openButtonIconModal({
                currentIconUrl: btn.iconUrl,
                title: `Иконка для "${btn.name}"`,
                onSelect: async (url) => {
                    btn.iconUrl = url;
                    saveGlobalButtons();
                    renderGlobalButtonsList();
                    renderSelectedVideoButtons();
                    updateNotionButtonState();
                },
                onDelete: async () => {
                    delete btn.iconUrl;
                    saveGlobalButtons();
                    renderGlobalButtonsList();
                    renderSelectedVideoButtons();
                    updateNotionButtonState();
                }
            });
        };

        if (moreBtn) {
            moreBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                openGlobalButtonActionsMenu(btn, moreBtn, {
                    triggerUpload,
                    onResetIcon: () => {
                        delete btn.iconUrl;
                        saveGlobalButtons();
                        renderGlobalButtonsList();
                        renderSelectedVideoButtons();
                        updateNotionButtonState();
                    },
                    onRename: () => {
                        if (viewModeDiv && editModeDiv && editInput) {
                            viewModeDiv.style.display = "none";
                            editModeDiv.style.display = "flex";
                            editInput.focus();
                        }
                    },
                    onDelete: () => {
                        if (confirm(`Удалить кнопку "${btn.name}" из глобальной базы? Она также исчезнет из настроек и вкладок "Описание" во всех видео.`)) {
                            globalButtons = globalButtons.filter(b => b.id !== btn.id);
                            saveGlobalButtons();

                            videos.forEach(v => {
                                if (v.buttons) {
                                    const origLen = v.buttons.length;
                                    v.buttons = v.buttons.filter(vb => vb.buttonId !== btn.id);
                                    if (v.buttons.length !== origLen) {
                                        if (currentUid) {
                                            try {
                                                updateDoc(doc(db, "users", currentUid, "videos", v.id), {
                                                    buttons: v.buttons
                                                });
                                            } catch (e) {
                                                console.error("Firestore sync error", e);
                                            }
                                        }
                                    }
                                }
                            });

                            if (!currentUid) {
                                localStorage.setItem("local_videos", JSON.stringify(videos));
                            }

                            renderGlobalButtonsList();
                            renderSelectedVideoButtons();
                            updateNotionButtonState();
                        }
                    }
                });
            });
        }

        if (!isSystem) {
            const cancelBtn = item.querySelector(".btn-cancel-edit-global-button");
            if (cancelBtn) {
                cancelBtn.addEventListener("click", () => {
                    viewModeDiv.style.display = "flex";
                    editModeDiv.style.display = "none";
                    editInput.value = btn.name;
                });
            }

            const saveEditAction = () => {
                const newName = editInput.value.trim();
                if (!newName) return;
                if (newName.toLowerCase() !== btn.name.toLowerCase() && globalButtons.some(b => b.name.toLowerCase() === newName.toLowerCase())) {
                    alert("Кнопка с таким названием уже существует!");
                    return;
                }

                btn.name = newName;
                saveGlobalButtons();

                renderGlobalButtonsList();
                renderSelectedVideoButtons();
                updateNotionButtonState();
            };

            const saveBtn = item.querySelector(".btn-save-edit-global-button");
            if (saveBtn) saveBtn.addEventListener("click", saveEditAction);
            if (editInput) {
                editInput.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") saveEditAction();
                });
            }
        }

        globalButtonsListContainer.appendChild(item);
    });
}

// Helper to update status pill badge on the sidebar header
function updateSidebarStatusPill(status) {
    const btn = document.getElementById("btnSidebarStatus");
    const dot = document.getElementById("detailStatusDot");
    const text = document.getElementById("detailStatusText");
    if (!btn) return;

    let bgColor = "rgba(99, 102, 241, 0.08)";
    let textColor = "var(--ch-purple)";
    let dotColor = "var(--ch-purple)";
    let textLabel = "Идея";

    if (status === "in_progress") {
        bgColor = "rgba(245, 158, 11, 0.08)";
        textColor = "#d97706";
        dotColor = "#f59e0b";
        textLabel = "Черновик";
    } else if (status === "editing") {
        bgColor = "rgba(59, 130, 246, 0.08)";
        textColor = "#2563eb";
        dotColor = "#3b82f6";
        textLabel = "В процессе";
    } else if (status === "published") {
        bgColor = "rgba(16, 185, 129, 0.08)";
        textColor = "#059669";
        dotColor = "#10b981";
        textLabel = "Опубликовано";
    }

    btn.style.backgroundColor = bgColor;
    btn.style.color = textColor;
    if (dot) dot.style.backgroundColor = dotColor;
    if (text) text.textContent = textLabel;
}

// Backward compatibility stub for carousel arrows
function updateCarouselScrollArrows() {
    // No-op for responsive grid layout
}

// Render dynamic links in the header links grid (Screenshot 2 style)
function updateNotionButtonState() {
    if (!videoButtonsContainer) return;
    videoButtonsContainer.innerHTML = "";

    const activeButtons = [];

    if (selectedVideo) {
        if (selectedVideo.buttons) {
            selectedVideo.buttons.forEach(vidBtn => {
                if (vidBtn.buttonId === "gb_whiteboard") {
                    const globalBtn = globalButtons.find(b => b.id === "gb_whiteboard") || { name: "Доска" };
                    const boardBtn = document.createElement("button");
                    boardBtn.type = "button";
                    boardBtn.className = "video-grid-btn";
                    boardBtn.title = globalBtn.name || "Доска";
                    boardBtn.style.cursor = "pointer";
                    boardBtn.innerHTML = `
                        <span class="video-grid-btn-icon-wrap">${getButtonIconHtml(globalBtn)}</span>
                        <span class="video-grid-btn-label">${escapeHtml(globalBtn.name || "Доска")}</span>
                        <svg class="video-grid-btn-arrow" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                            <polyline points="15 3 21 3 21 9"></polyline>
                            <line x1="10" y1="14" x2="21" y2="3"></line>
                        </svg>
                    `;
                    boardBtn.addEventListener("click", (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openVideoWhiteboardModal(selectedVideo.id);
                    });
                    activeButtons.push(boardBtn);
                } else if (vidBtn.url && vidBtn.url.trim() !== "") {
                    const globalBtn = globalButtons.find(b => b.id === vidBtn.buttonId);
                    if (globalBtn) {
                        const linkEl = document.createElement("a");
                        linkEl.href = vidBtn.url.trim();
                        linkEl.target = "_blank";
                        linkEl.className = "video-grid-btn";
                        linkEl.title = globalBtn.name;
                        linkEl.innerHTML = `
                            <span class="video-grid-btn-icon-wrap">${getButtonIconHtml(globalBtn)}</span>
                            <span class="video-grid-btn-label">${escapeHtml(globalBtn.name)}</span>
                            <svg class="video-grid-btn-arrow" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                <polyline points="15 3 21 3 21 9"></polyline>
                                <line x1="10" y1="14" x2="21" y2="3"></line>
                            </svg>
                        `;
                        activeButtons.push(linkEl);
                    }
                }
            });
        }

        if (selectedVideo.videoLink && selectedVideo.videoLink.trim() !== "") {
            const ytid = getYouTubeId(selectedVideo.videoLink);
            if (ytid) {
                const ytBtnObj = globalButtons.find(b => b.id === "gb_youtube_studio") || { name: "YouTube Studio" };
                const studioEl = document.createElement("a");
                studioEl.href = `https://studio.youtube.com/video/${ytid}/analytics/`;
                studioEl.target = "_blank";
                studioEl.className = "video-grid-btn";
                studioEl.title = "YouTube Studio";
                studioEl.innerHTML = `
                    <span class="video-grid-btn-icon-wrap">${getButtonIconHtml(ytBtnObj)}</span>
                    <span class="video-grid-btn-label">YouTube Studio</span>
                    <svg class="video-grid-btn-arrow" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                        <polyline points="15 3 21 3 21 9"></polyline>
                        <line x1="10" y1="14" x2="21" y2="3"></line>
                    </svg>
                `;
                activeButtons.push(studioEl);
            }
        }
    }

    activeButtons.forEach(btn => {
        videoButtonsContainer.appendChild(btn);
    });

    const wrapper = document.querySelector(".video-links-grid-wrapper") || document.querySelector(".video-links-carousel-wrapper");
    if (wrapper) {
        wrapper.style.display = "block";
    }
    videoButtonsContainer.style.display = activeButtons.length > 0 ? "grid" : "none";
}

function openImageLightbox(src) {
    const overlay = document.createElement("div");
    overlay.className = "image-lightbox-overlay";
    overlay.innerHTML = `<img src="${src}" class="image-lightbox-img">`;
    document.body.appendChild(overlay);

    overlay.offsetWidth; // trigger reflow
    overlay.classList.add("active");

    const close = () => {
        overlay.classList.remove("active");
        setTimeout(() => overlay.remove(), 200);
    };

    overlay.addEventListener("click", close);
    overlay.querySelector(".image-lightbox-img").addEventListener("click", (e) => {
        e.stopPropagation();
    });
}



// === ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ И DRAG-AND-DROP ===

function formatDateToRussian(dateString) {
    if (!dateString || dateString === "Без даты" || dateString === "не запланировано") return "не запланировано";
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return "не запланировано";

    const months = [
        "января", "февраля", "марта", "апреля", "мая", "июня",
        "июля", "августа", "сентября", "октября", "ноября", "декабря"
    ];

    const day = date.getDate();
    const month = months[date.getMonth()];
    const year = date.getFullYear();

    return `${day} ${month} ${year}`;
}

function formatCreatedDate(timestamp) {
    if (!timestamp) return "--";
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) return "--";

    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    const isSameDay = (d1, d2) =>
        d1.getFullYear() === d2.getFullYear() &&
        d1.getMonth() === d2.getMonth() &&
        d1.getDate() === d2.getDate();

    if (isSameDay(date, today)) {
        return "сегодня";
    } else if (isSameDay(date, yesterday)) {
        return "вчера";
    } else {
        return formatDateToRussian(date);
    }
}

// Рендеринг календарной сетки в настройках
function renderCalendarGrid() {
    const monthsRu = [
        'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
        'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
    ];
    if (calendarMonthYear) {
        calendarMonthYear.textContent = `${monthsRu[calendarMonth]} ${calendarYear}`;
    }

    const firstDay = new Date(calendarYear, calendarMonth, 1);
    let startDayOfWeek = firstDay.getDay() - 1;
    if (startDayOfWeek < 0) startDayOfWeek = 6; // Воскресенье -> 6

    const totalDays = new Date(calendarYear, calendarMonth + 1, 0).getDate();
    const prevMonthTotalDays = new Date(calendarYear, calendarMonth, 0).getDate();

    if (calendarDaysGrid) {
        calendarDaysGrid.innerHTML = '';

        // Предыдущий месяц
        for (let i = startDayOfWeek - 1; i >= 0; i--) {
            const dayNum = prevMonthTotalDays - i;
            const cell = createCalendarCell(dayNum, false, calendarMonth - 1, calendarYear);
            calendarDaysGrid.appendChild(cell);
        }

        // Текущий месяц
        for (let i = 1; i <= totalDays; i++) {
            const cell = createCalendarCell(i, true, calendarMonth, calendarYear);
            calendarDaysGrid.appendChild(cell);
        }

        // Следующий месяц
        const totalCells = startDayOfWeek + totalDays;
        const remainingCells = 42 - totalCells;
        for (let i = 1; i <= remainingCells; i++) {
            const cell = createCalendarCell(i, false, calendarMonth + 1, calendarYear);
            calendarDaysGrid.appendChild(cell);
        }
    }
}

function createCalendarCell(dayNum, isCurrentMonth, month, year) {
    let cellMonth = month;
    let cellYear = year;

    if (cellMonth < 0) {
        cellMonth = 11;
        cellYear--;
    } else if (cellMonth > 11) {
        cellMonth = 0;
        cellYear++;
    }

    const cell = document.createElement('span');
    cell.className = 'calendar-day-cell';
    cell.textContent = dayNum;

    if (!isCurrentMonth) {
        cell.classList.add('other-month');
    }

    const dateStr = `${cellYear}-${String(cellMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    if (selectedDueDate === dateStr) {
        cell.classList.add('selected');
    }

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    if (todayStr === dateStr) {
        cell.classList.add('today');
    }

    cell.addEventListener('click', (e) => {
        e.stopPropagation();
        setDueDate(dateStr);
        renderCalendarGrid();
    });

    return cell;
}

async function setDueDate(dateStr) {
    if (!selectedVideo) return;

    selectedDueDate = dateStr;
    selectedVideo.publishDate = dateStr;

    const formattedDate = formatDateToRussian(dateStr);
    selectedVideo.date = formattedDate;
    selectedVideo.dateLabel = formattedDate;

    // Обновляем текст на кнопке настроек
    if (dueDateBtnText) {
        dueDateBtnText.textContent = formattedDate;
    }
    // Обновляем кнопку очистки
    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.style.display = dateStr ? "flex" : "none";
    }
    // Обновляем статичный текст на вкладке Информация
    if (infoDate) {
        infoDate.textContent = formattedDate;
    }

    if (currentUid) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                publishDate: dateStr,
                date: formattedDate,
                dateLabel: formattedDate
            });
        } catch (err) {
            console.error("Ошибка при сохранении даты публикации в Firestore:", err);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }

    renderVideosList();

    if (dueDateDropdown) {
        dueDateDropdown.style.display = "none";
    }
}

async function clearDueDate() {
    if (!selectedVideo) return;

    selectedDueDate = "";
    selectedVideo.publishDate = "";

    const formattedDate = "не запланировано";
    selectedVideo.date = formattedDate;
    selectedVideo.dateLabel = formattedDate;

    if (dueDateBtnText) {
        dueDateBtnText.textContent = "Выбрать дату";
    }
    if (infoDate) {
        infoDate.textContent = formattedDate;
    }

    const btnClearDueDate = document.getElementById("btnClearDueDate");
    if (btnClearDueDate) {
        btnClearDueDate.style.display = "none";
    }

    if (currentUid) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", selectedVideo.id), {
                publishDate: "",
                date: formattedDate,
                dateLabel: formattedDate
            });
        } catch (err) {
            console.error("Ошибка при сохранении даты публикации в Firestore:", err);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }

    renderVideosList();
}

function updateDescriptionViewer(text) {
    if (!infoDescriptionViewer) return;
    if (!text) {
        infoDescriptionViewer.innerHTML = `<span style="color: var(--ch-text-gray); font-style: italic;">Нажмите, чтобы добавить описание...</span>`;
        return;
    }
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    let html = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    html = html.replace(urlRegex, (url) => {
        return `<a href="${url}" target="_blank" style="color: var(--ch-purple); text-decoration: underline; font-weight: 500;">${url}</a>`;
    });
    infoDescriptionViewer.innerHTML = html;
}

function initDragAndDrop() {
    let draggingElement = null;
    let placeholder = null;

    videosListContainer.addEventListener('dragstart', (e) => {
        const card = e.target.closest('.video-card');
        if (currentSort !== "manual" || !card || card.classList.contains('editing') || card.querySelector('.btn-restore')) {
            e.preventDefault();
            return;
        }
        draggingElement = card;
        card.classList.add('dragging');

        placeholder = document.createElement('div');
        placeholder.className = 'video-drag-placeholder';
        placeholder.style.height = `${draggingElement.offsetHeight}px`;

        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.getAttribute('data-id'));

        setTimeout(() => {
            if (draggingElement) {
                draggingElement.style.display = 'none';
            }
        }, 0);
    });

    videosListContainer.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!draggingElement || !placeholder) return;

        const afterElement = getDragAfterVideo(videosListContainer, e.clientX, e.clientY);
        if (afterElement) {
            videosListContainer.insertBefore(placeholder, afterElement);
        } else {
            videosListContainer.appendChild(placeholder);
        }
    });

    videosListContainer.addEventListener('dragend', (e) => {
        if (draggingElement) {
            draggingElement.style.display = '';
            draggingElement.classList.remove('dragging');
            draggingElement.removeAttribute('draggable');
        }
        if (placeholder && placeholder.parentNode) {
            placeholder.remove();
        }
        placeholder = null;
        draggingElement = null;
    });

    videosListContainer.addEventListener('drop', async (e) => {
        e.preventDefault();
        if (!draggingElement || !placeholder) return;

        const prevElement = placeholder.previousElementSibling;
        const nextElement = placeholder.nextElementSibling;

        placeholder.remove();
        placeholder = null;

        if (draggingElement) {
            draggingElement.style.display = '';
            draggingElement.classList.remove('dragging');
        }

        const videoId = draggingElement.getAttribute('data-id');
        const video = videos.find(v => v.id === videoId);
        if (!video) {
            draggingElement = null;
            return;
        }

        const prevVideoId = prevElement ? prevElement.getAttribute('data-id') : null;
        const nextVideoId = nextElement ? nextElement.getAttribute('data-id') : null;

        const prevVideo = videos.find(v => v.id === prevVideoId);
        const nextVideo = videos.find(v => v.id === nextVideoId);

        let newOrder = 0;
        if (!prevVideo && !nextVideo) {
            newOrder = 0;
        } else if (!prevVideo) {
            newOrder = (nextVideo.order !== undefined ? nextVideo.order : 0) - 1000;
        } else if (!nextVideo) {
            newOrder = (prevVideo.order !== undefined ? prevVideo.order : 0) + 1000;
        } else {
            const prevOrder = prevVideo.order !== undefined ? prevVideo.order : 0;
            const nextOrder = nextVideo.order !== undefined ? nextVideo.order : 0;
            newOrder = (prevOrder + nextOrder) / 2;
        }

        video.order = newOrder;

        if (currentUid && videoId) {
            try {
                await updateDoc(doc(db, "users", currentUid, "videos", videoId), {
                    order: newOrder
                });
            } catch (err) {
                console.error("Ошибка при переупорядочивании видео:", err);
            }
        } else {
            localStorage.setItem("local_videos", JSON.stringify(videos));
            renderVideosList();
        }
        draggingElement = null;
    });
}

function getDragAfterVideo(container, x, y) {
    const dragElements = [...container.querySelectorAll('.video-card:not(.dragging):not(.video-drag-placeholder)')];
    if (dragElements.length === 0) return null;

    let closest = null;
    let minDistance = Infinity;

    dragElements.forEach(child => {
        const box = child.getBoundingClientRect();
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;
        const distance = Math.hypot(x - centerX, y - centerY);

        if (distance < minDistance) {
            minDistance = distance;
            closest = { element: child, box: box, centerX: centerX, centerY: centerY };
        }
    });

    if (!closest) return null;

    const box = closest.box;
    if (y < box.top) {
        return closest.element;
    } else if (y > box.bottom) {
        return closest.element.nextElementSibling;
    } else {
        if (x < closest.centerX) {
            return closest.element;
        } else {
            return closest.element.nextElementSibling;
        }
    }
}


function initTouchDragAndDrop() {
    let touchStartTimer = null;
    let touchDraggingElement = null;
    let startY = 0;
    let startX = 0;
    let placeholder = null;

    const removePassiveListeners = () => {
        window.removeEventListener('touchmove', handleTouchMovePassive);
        window.removeEventListener('touchend', handleTouchEndPassive);
        window.removeEventListener('touchcancel', handleTouchEndPassive);
    };

    const handleTouchMovePassive = (e) => {
        const touch = e.touches[0];
        if (Math.abs(touch.clientY - startY) > 10 || Math.abs(touch.clientX - startX) > 10) {
            if (touchStartTimer) {
                clearTimeout(touchStartTimer);
                touchStartTimer = null;
            }
            removePassiveListeners();
        }
    };

    const handleTouchEndPassive = () => {
        if (touchStartTimer) {
            clearTimeout(touchStartTimer);
            touchStartTimer = null;
        }
        removePassiveListeners();
    };

    const resetTouchState = () => {
        if (touchStartTimer) {
            clearTimeout(touchStartTimer);
            touchStartTimer = null;
        }
        removePassiveListeners();
        window.removeEventListener('touchmove', handleTouchMoveActive);
        window.removeEventListener('touchend', handleTouchEndActive);
        window.removeEventListener('touchcancel', resetTouchState);

        if (touchDraggingElement) {
            touchDraggingElement.classList.remove('dragging');
            touchDraggingElement.removeAttribute('draggable');
            if (touchDraggingElement._preventSelection) {
                window.removeEventListener('selectstart', touchDraggingElement._preventSelection, { capture: true });
                window.removeEventListener('contextmenu', touchDraggingElement._preventSelection, { capture: true });
                delete touchDraggingElement._preventSelection;
            }
        }
        if (placeholder && placeholder.parentNode) {
            placeholder.remove();
        }
        placeholder = null;
        touchDraggingElement = null;
    };

    const handleTouchStart = (e) => {
        if (e.touches.length > 1) return;
        if (currentSort !== "manual") return;

        // Предотвращаем срабатывание драга, если кликнули на селект статуса или другие интерактивные элементы
        if (e.target.closest('button, input, textarea, a, select')) {
            return;
        }

        const touch = e.touches[0];
        startY = touch.clientY;
        startX = touch.clientX;

        const card = e.target.closest('.video-card');
        if (!card || card.classList.contains('editing') || card.querySelector('.btn-restore')) return;

        const preventSelection = (evt) => {
            evt.preventDefault();
        };

        window.addEventListener('touchmove', handleTouchMovePassive, { passive: true });
        window.addEventListener('touchend', handleTouchEndPassive, { passive: true });
        window.addEventListener('touchcancel', handleTouchEndPassive, { passive: true });

        touchStartTimer = setTimeout(() => {
            removePassiveListeners();

            touchDraggingElement = card;
            touchDraggingElement.classList.add('dragging');
            touchDraggingElement.setAttribute('draggable', 'true');

            window.addEventListener('selectstart', preventSelection, { capture: true });
            window.addEventListener('contextmenu', preventSelection, { capture: true });
            touchDraggingElement._preventSelection = preventSelection;

            window.addEventListener('touchmove', handleTouchMoveActive, { passive: false });
            window.addEventListener('touchend', handleTouchEndActive, { passive: true });
            window.addEventListener('touchcancel', resetTouchState, { passive: true });

            if (navigator.vibrate) {
                navigator.vibrate(50);
            }
        }, 300);
    };

    const handleTouchMoveActive = (e) => {
        if (!touchDraggingElement) return;
        e.preventDefault();

        const touch = e.touches[0];

        if (!placeholder) {
            placeholder = document.createElement('div');
            placeholder.className = 'video-drag-placeholder';
            placeholder.style.height = `${touchDraggingElement.offsetHeight}px`;
        }

        const afterElement = getDragAfterVideo(videosListContainer, touch.clientX, touch.clientY);
        if (afterElement) {
            videosListContainer.insertBefore(placeholder, afterElement);
        } else {
            videosListContainer.appendChild(placeholder);
        }
    };

    const handleTouchEndActive = async (e) => {
        if (touchStartTimer) {
            clearTimeout(touchStartTimer);
            touchStartTimer = null;
        }

        if (!touchDraggingElement || !placeholder) {
            resetTouchState();
            return;
        }

        const prevElement = placeholder.previousElementSibling;
        const nextElement = placeholder.nextElementSibling;
        const draggingEl = touchDraggingElement;

        resetTouchState();

        const videoId = draggingEl.getAttribute('data-id');
        const video = videos.find(v => v.id === videoId);
        if (!video) return;

        const prevVideoId = prevElement ? prevElement.getAttribute('data-id') : null;
        const nextVideoId = nextElement ? nextElement.getAttribute('data-id') : null;

        const prevVideo = videos.find(v => v.id === prevVideoId);
        const nextVideo = videos.find(v => v.id === nextVideoId);

        let newOrder = 0;
        if (!prevVideo && !nextVideo) {
            newOrder = 0;
        } else if (!prevVideo) {
            newOrder = (nextVideo.order !== undefined ? nextVideo.order : 0) - 1000;
        } else if (!nextVideo) {
            newOrder = (prevVideo.order !== undefined ? prevVideo.order : 0) + 1000;
        } else {
            const prevOrder = prevVideo.order !== undefined ? prevVideo.order : 0;
            const nextOrder = nextVideo.order !== undefined ? nextVideo.order : 0;
            newOrder = (prevOrder + nextOrder) / 2;
        }

        video.order = newOrder;

        if (currentUid && videoId) {
            try {
                await updateDoc(doc(db, "users", currentUid, "videos", videoId), {
                    order: newOrder
                });
            } catch (err) {
                console.error("Ошибка при touch-перетаскивании видео:", err);
            }
        } else {
            localStorage.setItem("local_videos", JSON.stringify(videos));
            renderVideosList();
        }
    };

    videosListContainer.addEventListener('touchstart', handleTouchStart, { passive: true });
}

function updateTabCounts() {
    let activeVideos = videos.filter(v => !v.deleted);
    if (channels && channels.length > 0 && currentChannelId) {
        if (currentChannelId === "no_channel") {
            activeVideos = activeVideos.filter(v => !v.channelId || !channels.some(ch => ch.id === v.channelId));
        } else {
            activeVideos = activeVideos.filter(v => v.channelId === currentChannelId);
        }
    }

    const countMap = {
        idea: activeVideos.filter(v => v.status === "idea").length,
        in_progress: activeVideos.filter(v => v.status === "in_progress").length,
        editing: activeVideos.filter(v => v.status === "editing").length,
        published: activeVideos.filter(v => v.status === "published").length
    };

    const tabLabels = {
        idea: "Идеи",
        in_progress: "Черновик",
        editing: "В процессе",
        published: "Опубликовано"
    };

    const tabIcons = {
        idea: `<svg class="tab-icon" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M16,7a8.36,8.36,0,0,0-8,8,8.4,8.4,0,0,0,2.29,5.7A4.56,4.56,0,0,1,12,24a1,1,0,0,0,1,1h6a1,1,0,0,0,1-1,4.46,4.46,0,0,1,1.69-3.28A7.87,7.87,0,0,0,24,15a8.17,8.17,0,0,0-2.44-5.83A7.67,7.67,0,0,0,16,7Zm4.34,12.28A6.87,6.87,0,0,0,18.09,23H13.91a7,7,0,0,0-2.2-3.71A6.41,6.41,0,0,1,10,15a6.29,6.29,0,0,1,6-6,5.63,5.63,0,0,1,4.13,1.6A6.16,6.16,0,0,1,22,15,5.93,5.93,0,0,1,20.31,19.28Z"></path><path d="M19,26H13a1,1,0,0,0,0,2h6a1,1,0,0,0,0-2Z"></path><path d="M18,29H14a1,1,0,0,0,0,2h4a1,1,0,0,0,0-2Z"></path><path d="M16,5a1,1,0,0,0,1-1V2a1,1,0,0,0-2,0V4A1,1,0,0,0,16,5Z"></path><path d="M5,14H3a1,1,0,0,0,0,2H5a1,1,0,0,0,0-2Z"></path><path d="M29,14H27a1,1,0,0,0,0,2h2a1,1,0,0,0,0-2Z"></path><path d="M25.9,5.1a1,1,0,0,0-1.41,0L23.07,6.51a1,1,0,0,0,0,1.42,1,1,0,0,0,.71.29,1,1,0,0,0,.71-.29L25.9,6.51A1,1,0,0,0,25.9,5.1Z"></path><path d="M8.93,7.93a1,1,0,0,0,0-1.42L7.51,5.1A1,1,0,0,0,6.1,6.51L7.51,7.93a1,1,0,0,0,.71.29A1,1,0,0,0,8.93,7.93Z"></path></svg>`,
        in_progress: `<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`,
        editing: `<svg class="tab-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12.296 3.464 3.02 3.956"></path><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"></path><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><path d="m6.18 5.276 3.1 3.899"></path></svg>`,
        published: `<svg class="tab-icon" viewBox="0 0 16 16" fill="currentColor"><path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14m0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16" /><path d="m10.97 4.97-.02.022-3.473 4.425-2.093-2.094a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-1.071-1.05" /></svg>`
    };

    const tabBtns = document.querySelectorAll(".filters-tabs .tab-btn");
    tabBtns.forEach(btn => {
        const filterVal = btn.dataset.filter;
        if (tabLabels[filterVal] !== undefined) {
            const iconHtml = tabIcons[filterVal] || "";
            btn.innerHTML = `${iconHtml}<span>${tabLabels[filterVal]}</span> <span class="tab-count">${countMap[filterVal]}</span>`;
        }
    });
    requestAnimationFrame(() => updateFiltersTabsIndicator());
}

// Плавный индикатор и перетаскивание курсором для вкладок статусов (как в шапке todo)
function updateFiltersTabsIndicator(targetBtn) {
    const tabsEl = document.getElementById("filtersTabs");
    const indicator = document.getElementById("filtersTabsIndicator");
    if (!tabsEl || !indicator) return;
    if (indicator.classList.contains("dragging")) return;

    const activeEl = targetBtn !== undefined ? targetBtn : tabsEl.querySelector(".tab-btn.active");
    if (!activeEl || tabsEl.offsetParent === null) {
        indicator.classList.remove("active");
        return;
    }

    indicator.style.width = `${activeEl.offsetWidth}px`;
    indicator.style.transform = `translateX(${activeEl.offsetLeft}px)`;
    indicator.classList.add("active");
}

function initFiltersTabsDragGesture() {
    const tabsEl = document.getElementById("filtersTabs");
    const indicator = document.getElementById("filtersTabsIndicator");
    if (!tabsEl || !indicator) return;

    let isDragging = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let tabsRect = null;
    let items = [];
    let hoveredItem = null;

    tabsEl.addEventListener("dragstart", (e) => e.preventDefault());

    function findItemByClientX(clientX) {
        if (!items.length) return null;
        let closest = items[0];
        let minDist = Infinity;
        for (const item of items) {
            const r = item.getBoundingClientRect();
            if (clientX >= r.left && clientX <= r.right) return item;
            const center = r.left + r.width / 2;
            const dist = Math.abs(clientX - center);
            if (dist < minDist) {
                minDist = dist;
                closest = item;
            }
        }
        return closest;
    }

    function onPointerDown(e) {
        if (e.button && e.button !== 0) return;
        items = Array.from(tabsEl.querySelectorAll(".tab-btn")).filter(el => el.offsetParent !== null);
        if (items.length < 2) return;

        tabsRect = tabsEl.getBoundingClientRect();
        if (!tabsRect || !tabsRect.width) return;

        isDragging = true;
        hasMoved = false;
        startX = e.clientX;
        startY = e.clientY;
        currentX = e.clientX;
        hoveredItem = findItemByClientX(currentX);
    }

    function onPointerMove(e) {
        if (!isDragging) return;
        const dx = Math.abs(e.clientX - startX);
        const dy = Math.abs(e.clientY - startY);

        if (!hasMoved) {
            if (dx > 5 && dx >= dy) {
                hasMoved = true;
                indicator.classList.add("dragging", "active");
                tabsEl.classList.add("is-dragging");
            } else if (dy > 8) {
                isDragging = false;
                return;
            }
        }

        if (hasMoved) {
            e.preventDefault();
            currentX = e.clientX;
            const target = findItemByClientX(currentX);
            if (target) {
                hoveredItem = target;
                items.forEach(it => it.classList.toggle("active", it === target));
                const w = target.offsetWidth;
                const relX = (currentX - tabsRect.left + tabsEl.scrollLeft) - (w / 2);
                const minX = items[0].offsetLeft;
                const lastItem = items[items.length - 1];
                const maxX = lastItem.offsetLeft + lastItem.offsetWidth - w;
                const clampedX = Math.max(minX, Math.min(maxX, relX));
                indicator.style.width = `${w}px`;
                indicator.style.transform = `translateX(${clampedX}px)`;
            }
        }
    }

    function onPointerEnd() {
        if (!isDragging) return;
        isDragging = false;
        if (!hasMoved) return;

        indicator.classList.remove("dragging");
        tabsEl.classList.remove("is-dragging");
        const target = hoveredItem || findItemByClientX(currentX);
        if (target) {
            const filterVal = target.dataset.filter;
            updateFiltersTabsIndicator(target);
            if (filterVal && currentFilter !== filterVal) {
                updateHashRoute(filterVal, currentChannelId);
            }
        } else {
            items.forEach(it => it.classList.toggle("active", it.dataset.filter === currentFilter));
            updateFiltersTabsIndicator();
        }

        const preventClick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            window.removeEventListener("click", preventClick, true);
        };
        window.addEventListener("click", preventClick, true);
        setTimeout(() => window.removeEventListener("click", preventClick, true), 120);
    }

    tabsEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);

    if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => updateFiltersTabsIndicator());
        ro.observe(tabsEl);
    }
    window.addEventListener("resize", () => updateFiltersTabsIndicator());
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => updateFiltersTabsIndicator());
    }
}

function renderTags() {
    if (!selectedVideo) {
        if (infoTags) infoTags.innerHTML = "";
        return;
    }
    const tagsList = selectedVideo.tags || [];
    infoTags.innerHTML = tagsList.map(tag => {
        const displayTag = tag.startsWith("#") ? tag.substring(1) : tag;
        return `
            <span class="tag-badge ${getTagColorClass(tag)}" data-tag="${tag}">${displayTag}<span class="btn-remove-tag" data-tag="${tag}">&times;</span></span>
        `;
    }).join('') + `<button class="btn-add-tag" id="btnAddTag" data-tip="Добавить теги">+</button>`;

    // Add event listeners to delete buttons
    infoTags.querySelectorAll(".btn-remove-tag").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const tagToRemove = btn.dataset.tag;
            removeTagFromVideo(tagToRemove);
        });
    });

    // Add event listener to plus button
    const btnAddTag = document.getElementById("btnAddTag");
    if (btnAddTag) {
        btnAddTag.addEventListener("click", (e) => {
            e.stopPropagation();
            toggleTagsDropdown(e);
        });
    }

    // Инициализируем кастомную подсказку для новых динамических элементов
    if (typeof initTooltips === "function") {
        initTooltips();
    }
}

function removeTagFromVideo(tagToRemove) {
    if (!selectedVideo) return;
    const currentTags = selectedVideo.tags || [];
    const newTags = currentTags.filter(t => t !== tagToRemove);
    updateTagsState(newTags);
}

async function updateTagsState(newTags) {
    if (!selectedVideo) return;
    selectedVideo.tags = newTags;
    await saveVideoData("tags", newTags);
    renderVideosList();
    renderTags();
    renderFilterDropdown();
}

function getAllUniqueTags() {
    const allTagsSet = new Set();
    videos.forEach(v => {
        if (v.tags && Array.isArray(v.tags)) {
            v.tags.forEach(tag => {
                if (tag && tag.trim() !== "") {
                    allTagsSet.add(tag.trim());
                }
            });
        }
    });
    return Array.from(allTagsSet);
}

let tagConfigs = {};
let activeTagEdit = null;
const tagColorsList = ["purple", "blue", "green", "yellow", "orange", "red", "pink", "teal", "indigo", "gray"];

function loadTagConfigs() {
    try {
        const stored = localStorage.getItem("creatorhub_tag_configs");
        if (stored) {
            tagConfigs = JSON.parse(stored);
        }
    } catch (e) {
        console.error("Error loading tag configs", e);
    }
}

function saveTagConfigs() {
    try {
        localStorage.setItem("creatorhub_tag_configs", JSON.stringify(tagConfigs));
    } catch (e) {
        console.error("Error saving tag configs", e);
    }
}

function getTagColorClass(tag) {
    if (tagConfigs[tag] && tagConfigs[tag].color) {
        return `tag-color-${tagConfigs[tag].color}`;
    }
    if (tag) {
        let hash = 0;
        const tagStr = String(tag);
        for (let i = 0; i < tagStr.length; i++) {
            hash = tagStr.charCodeAt(i) + ((hash << 5) - hash);
        }
        const index = Math.abs(hash) % tagColorsList.length;
        return `tag-color-${tagColorsList[index]}`;
    }
    return "tag-color-purple";
}

function toggleTagsDropdown(event) {
    let dropdown = infoTags.querySelector(".tag-dropdown");
    if (dropdown) {
        if (dropdown.style.display === "flex") {
            dropdown.style.display = "none";
        } else {
            dropdown.style.display = "flex";
            dropdown.querySelector(".tag-dropdown-search").value = "";
            dropdown.querySelector(".tag-dropdown-search").focus();
            activeTagEdit = null;
            renderDropdownList(dropdown);
        }
        return;
    }

    dropdown = document.createElement("div");
    dropdown.className = "tag-dropdown";
    dropdown.style.display = "flex";

    dropdown.innerHTML = `
        <input type="text" class="tag-dropdown-search" placeholder="Поиск или новый тег..." autocomplete="off">
        <div class="tag-dropdown-list"></div>
        <div class="tag-dropdown-create" style="display: none;">
            <button class="btn-create-tag"></button>
        </div>
    `;

    infoTags.appendChild(dropdown);

    dropdown.addEventListener("click", (e) => {
        e.stopPropagation();
    });

    const searchInput = dropdown.querySelector(".tag-dropdown-search");
    searchInput.focus();

    searchInput.addEventListener("input", () => {
        renderDropdownList(dropdown);
    });

    searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            const val = searchInput.value.trim();
            if (val) {
                const currentTags = selectedVideo.tags || [];
                if (!currentTags.includes(val)) {
                    updateTagsState([...currentTags, val]);
                }
                searchInput.value = "";
                renderDropdownList(dropdown);
            }
        }
    });

    renderDropdownList(dropdown);
}

function renderDropdownList(dropdown) {
    const searchInput = dropdown.querySelector(".tag-dropdown-search");
    const query = searchInput.value.trim().toLowerCase();
    const listContainer = dropdown.querySelector(".tag-dropdown-list");
    const createContainer = dropdown.querySelector(".tag-dropdown-create");
    const createBtn = dropdown.querySelector(".btn-create-tag");

    listContainer.innerHTML = "";

    const uniqueTags = getAllUniqueTags();
    const currentTags = selectedVideo.tags || [];

    const filteredTags = uniqueTags.filter(tag => tag.toLowerCase().includes(query));

    filteredTags.forEach(tag => {
        const isSelected = currentTags.includes(tag);
        const itemWrapper = document.createElement("div");
        itemWrapper.className = "tag-dropdown-item-wrapper";

        const isEditingThis = activeTagEdit === tag;

        const item = document.createElement("div");
        item.className = `tag-dropdown-item${isSelected ? ' selected' : ''}`;
        item.innerHTML = `
            <span style="display: flex; align-items: center; gap: 6px;">
                <span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%;" class="${getTagColorClass(tag)}"></span>
                <span>${tag}</span>
            </span>
            <span style="display: flex; align-items: center; gap: 4px;">
                ${isSelected ? '<span style="font-size: 0.8rem; margin-right: 4px;">✓</span>' : ''}
                <button class="btn-edit-tag-inline" title="Редактировать тег">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 20h9"></path>
                        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
                    </svg>
                </button>
            </span>
        `;

        const btnEdit = item.querySelector(".btn-edit-tag-inline");
        btnEdit.addEventListener("click", (e) => {
            e.stopPropagation();
            activeTagEdit = isEditingThis ? null : tag;
            renderDropdownList(dropdown);
        });

        item.addEventListener("click", () => {
            if (isSelected) {
                updateTagsState(currentTags.filter(t => t !== tag));
            } else {
                updateTagsState([...currentTags, tag]);
            }
            searchInput.focus();
        });

        itemWrapper.appendChild(item);

        if (isEditingThis) {
            const editPanel = document.createElement("div");
            editPanel.className = "tag-edit-panel";

            const currentColor = tagConfigs[tag]?.color || "purple";

            editPanel.innerHTML = `
                <div class="tag-edit-title">Параметры тега</div>
                <input type="text" class="tag-edit-input" value="${tag}" placeholder="Название тега...">
                <div class="tag-color-picker">
                    ${tagColorsList.map(c => `
                        <div class="color-bubble tag-color-${c} ${currentColor === c ? 'selected' : ''}" data-color="${c}"></div>
                    `).join('')}
                </div>
                <div class="tag-edit-actions">
                    <button class="btn-tag-edit-delete" title="Удалить тег глобально">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                        <span style="margin-left: 4px; font-size: 0.72rem;">Удалить</span>
                    </button>
                    <div class="tag-edit-actions-right">
                        <button class="btn-tag-edit-cancel">Отмена</button>
                        <button class="btn-tag-edit-save">ОК</button>
                    </div>
                </div>
            `;

            const bubbles = editPanel.querySelectorAll(".color-bubble");
            bubbles.forEach(b => {
                b.addEventListener("click", (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    bubbles.forEach(x => x.classList.remove("selected"));
                    b.classList.add("selected");
                });
            });

            editPanel.querySelector(".btn-tag-edit-cancel").addEventListener("click", () => {
                activeTagEdit = null;
                renderDropdownList(dropdown);
            });

            editPanel.querySelector(".btn-tag-edit-delete").addEventListener("click", async () => {
                if (confirm(`Удалить тег "${tag}" у всех видео?`)) {
                    activeTagEdit = null;
                    await deleteTagGlobally(tag);
                    renderDropdownList(dropdown);
                }
            });

            editPanel.querySelector(".btn-tag-edit-save").addEventListener("click", async () => {
                const newName = editPanel.querySelector(".tag-edit-input").value.trim();
                const selectedBubble = editPanel.querySelector(".color-bubble.selected");
                const newColor = selectedBubble ? selectedBubble.dataset.color : "purple";

                if (newName) {
                    activeTagEdit = null;
                    await renameAndColorTag(tag, newName, newColor);
                    renderDropdownList(dropdown);
                }
            });

            itemWrapper.appendChild(editPanel);
        }

        listContainer.appendChild(itemWrapper);
    });

    const inputVal = searchInput.value.trim();
    if (inputVal && !uniqueTags.some(t => t.toLowerCase() === inputVal.toLowerCase())) {
        createContainer.style.display = "flex";
        createBtn.textContent = `+ Создать тег "${inputVal}"`;
        const newBtn = createBtn.cloneNode(true);
        createBtn.parentNode.replaceChild(newBtn, createBtn);
        newBtn.addEventListener("click", () => {
            const currentTags = selectedVideo.tags || [];
            updateTagsState([...currentTags, inputVal]);
            searchInput.value = "";
            renderDropdownList(dropdown);
        });
    } else {
        createContainer.style.display = "none";
    }
}

async function renameAndColorTag(oldTag, newName, color) {
    if (!newName) return;
    delete tagConfigs[oldTag];
    tagConfigs[newName] = { color: color };
    saveTagConfigs();

    videos.forEach(v => {
        if (v.tags && Array.isArray(v.tags)) {
            const mapped = v.tags.map(t => t === oldTag ? newName : t);
            v.tags = Array.from(new Set(mapped));
        }
    });

    if (currentUid) {
        const promises = videos.map(async (v) => {
            try {
                await updateDoc(doc(db, "users", currentUid, "videos", v.id), {
                    tags: v.tags
                });
            } catch (err) {
                console.error("Error updating tag on video:", v.id, err);
            }
        });
        await Promise.all(promises);
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }
    renderVideosList();
    renderTags();
}

async function deleteTagGlobally(oldTag) {
    delete tagConfigs[oldTag];
    saveTagConfigs();

    videos.forEach(v => {
        if (v.tags && Array.isArray(v.tags)) {
            v.tags = v.tags.filter(t => t !== oldTag);
        }
    });

    if (currentUid) {
        const promises = videos.map(async (v) => {
            try {
                await updateDoc(doc(db, "users", currentUid, "videos", v.id), {
                    tags: v.tags
                });
            } catch (err) {
                console.error("Error deleting tag from video:", v.id, err);
            }
        });
        await Promise.all(promises);
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }
    renderVideosList();
    renderTags();
}

function setViewMode(mode) {
    currentViewMode = mode;
    localStorage.setItem("creatorhub_view_mode", mode);
    if (typeof currentFilter !== "undefined") {
        localStorage.setItem(`creatorhub_view_mode_${currentFilter}`, mode);
    }

    const container = document.getElementById("videosListContainer");
    const btnList = document.getElementById("btnListView");
    const btnGrid = document.getElementById("btnGridView");

    if (mode === "grid") {
        if (container) container.classList.add("grid-view");
        if (btnGrid) btnGrid.classList.add("active");
        if (btnList) btnList.classList.remove("active");
    } else {
        if (container) container.classList.remove("grid-view");
        if (btnList) btnList.classList.add("active");
        if (btnGrid) btnGrid.classList.remove("active");
    }
    requestAnimationFrame(() => updateViewTogglesIndicator());
}

// Плавный индикатор и перетаскивание курсором для переключателя вида (Список / Сетка)
function updateViewTogglesIndicator(targetBtn) {
    const togglesEl = document.getElementById("viewToggles");
    const indicator = document.getElementById("viewTogglesIndicator");
    if (!togglesEl || !indicator) return;
    if (indicator.classList.contains("dragging")) return;

    const activeEl = targetBtn !== undefined ? targetBtn : togglesEl.querySelector(".view-btn.active");
    if (!activeEl || togglesEl.offsetParent === null) {
        indicator.classList.remove("active");
        return;
    }

    indicator.style.width = `${activeEl.offsetWidth}px`;
    indicator.style.transform = `translateX(${activeEl.offsetLeft}px)`;
    indicator.classList.add("active");
}

function initViewTogglesDragGesture() {
    const togglesEl = document.getElementById("viewToggles");
    const indicator = document.getElementById("viewTogglesIndicator");
    if (!togglesEl || !indicator) return;

    let isDragging = false;
    let hasMoved = false;
    let startX = 0;
    let startY = 0;
    let currentX = 0;
    let togglesRect = null;
    let items = [];
    let hoveredItem = null;

    togglesEl.addEventListener("dragstart", (e) => e.preventDefault());

    function findItemByClientX(clientX) {
        if (!items.length) return null;
        let closest = items[0];
        let minDist = Infinity;
        for (const item of items) {
            const r = item.getBoundingClientRect();
            if (clientX >= r.left && clientX <= r.right) return item;
            const center = r.left + r.width / 2;
            const dist = Math.abs(clientX - center);
            if (dist < minDist) {
                minDist = dist;
                closest = item;
            }
        }
        return closest;
    }

    function onPointerDown(e) {
        if (e.button && e.button !== 0) return;
        items = Array.from(togglesEl.querySelectorAll(".view-btn")).filter(el => el.offsetParent !== null);
        if (items.length < 2) return;

        togglesRect = togglesEl.getBoundingClientRect();
        if (!togglesRect || !togglesRect.width) return;

        isDragging = true;
        hasMoved = false;
        startX = e.clientX;
        startY = e.clientY;
        currentX = e.clientX;
        hoveredItem = findItemByClientX(currentX);
    }

    function onPointerMove(e) {
        if (!isDragging) return;
        const dx = Math.abs(e.clientX - startX);
        const dy = Math.abs(e.clientY - startY);

        if (!hasMoved) {
            if (dx > 4 && dx >= dy) {
                hasMoved = true;
                indicator.classList.add("dragging", "active");
                if (typeof hideTip === "function") hideTip();
            } else if (dy > 8) {
                isDragging = false;
                return;
            }
        }

        if (hasMoved) {
            e.preventDefault();
            currentX = e.clientX;
            const target = findItemByClientX(currentX);
            if (target) {
                hoveredItem = target;
                items.forEach(it => it.classList.toggle("active", it === target));
                const w = target.offsetWidth;
                const relX = (currentX - togglesRect.left) - (w / 2);
                const minX = items[0].offsetLeft;
                const lastItem = items[items.length - 1];
                const maxX = lastItem.offsetLeft + lastItem.offsetWidth - w;
                const clampedX = Math.max(minX, Math.min(maxX, relX));
                indicator.style.width = `${w}px`;
                indicator.style.transform = `translateX(${clampedX}px)`;
            }
        }
    }

    function onPointerEnd() {
        if (!isDragging) return;
        isDragging = false;
        if (!hasMoved) return;

        indicator.classList.remove("dragging");
        const target = hoveredItem || findItemByClientX(currentX);
        if (target) {
            const mode = target.dataset.mode || (target.id === "btnGridView" ? "grid" : "list");
            updateViewTogglesIndicator(target);
            if (currentViewMode !== mode) {
                setViewMode(mode);
            }
        } else {
            updateViewTogglesIndicator();
        }

        const preventClick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            window.removeEventListener("click", preventClick, true);
        };
        window.addEventListener("click", preventClick, true);
        setTimeout(() => window.removeEventListener("click", preventClick, true), 120);
    }

    togglesEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    window.addEventListener("resize", () => updateViewTogglesIndicator());
}

/* ================= TOOLTIPS SYSTEM ================= */
const tooltipEl = document.getElementById('customTooltip');
function initTooltips() {
    const elements = document.querySelectorAll('[data-tip]');
    elements.forEach(el => {
        if (!el.dataset.tooltipAttached) {
            el.dataset.tooltipAttached = "true";
            el.addEventListener('mouseenter', showTip);
            el.addEventListener('mouseleave', hideTip);
            el.addEventListener('click', hideTip);
        }
    });
}

function showTip(e) {
    if (!tooltipEl) return;
    const el = e.currentTarget;
    const text = el.getAttribute('data-tip');
    if (!text) return;

    tooltipEl.textContent = text;
    tooltipEl.classList.add('visible');

    const rect = el.getBoundingClientRect();

    // Position tooltip ABOVE the button
    let top = rect.top - tooltipEl.offsetHeight - 8;

    // Fallback to below if no space above
    if (top < 0) {
        top = rect.bottom + 8;
    }

    let left = rect.left + (rect.width / 2) - (tooltipEl.offsetWidth / 2);
    if (left < 10) left = 10;
    if (left + tooltipEl.offsetWidth > window.innerWidth) {
        left = window.innerWidth - tooltipEl.offsetWidth - 10;
    }

    tooltipEl.style.top = `${top}px`;
    tooltipEl.style.left = `${left}px`;
}

function hideTip() {
    if (tooltipEl) tooltipEl.classList.remove('visible');
}

// === MOBILE BOTTOM SHEET FOR VIDEO DETAILS ===
function openDetailSidebarMobile() {
    const overlay = document.getElementById("detailSidebarOverlay");
    if (!detailSidebar || !overlay) return;

    overlay.style.display = "block";
    detailSidebar.style.display = "flex";

    detailSidebar.classList.remove("collapsed");
    detailSidebar.classList.add("expanded");
    detailSidebar.style.transform = "";

    // Force reflow
    detailSidebar.offsetHeight;

    overlay.classList.add("active");
    detailSidebar.classList.add("active");
}

function closeDetailSidebarMobile() {
    const overlay = document.getElementById("detailSidebarOverlay");
    if (!detailSidebar || !overlay) return;

    overlay.classList.remove("active");
    detailSidebar.classList.remove("active", "expanded", "collapsed");
    detailSidebar.style.transform = "";

    setTimeout(() => {
        if (!detailSidebar.classList.contains("active")) {
            overlay.style.display = "none";
            detailSidebar.style.display = "none";
        }
    }, 300);
}

function initVideoDetailMobileBottomSheet() {
    const overlay = document.getElementById("detailSidebarOverlay");
    if (!detailSidebar || !overlay) return;

    const dragHandleContainer = detailSidebar.querySelector(".detail-sidebar-drag-handle-container");

    overlay.addEventListener("click", () => {
        if (window.innerWidth <= 900) {
            closeDetailSidebarMobile();
        }
    });

    if (!dragHandleContainer) return;

    let startY = 0;
    let currentY = 0;
    let startTranslateY = 0;
    let isDragging = false;

    function onTouchStart(e) {
        if (window.innerWidth > 900) return; // Only mobile

        const isHandle = e.target.closest(".detail-sidebar-drag-handle-container") || e.target.closest(".detail-title-block");

        if (!isHandle && detailSidebar.scrollTop > 0) {
            return;
        }

        startY = e.touches[0].clientY;
        currentY = startY;

        if (detailSidebar.classList.contains("expanded")) {
            startTranslateY = 0;
        } else {
            startTranslateY = window.innerHeight * 0.40;
        }

        isDragging = true;
        detailSidebar.style.transition = "none";
    }

    function onTouchMove(e) {
        if (!isDragging) return;

        currentY = e.touches[0].clientY;
        const deltaY = currentY - startY;

        let newTranslateY = startTranslateY + deltaY;

        if (newTranslateY < 0) {
            newTranslateY = newTranslateY * 0.3; // Rubber-band
        }

        detailSidebar.style.transform = `translateY(${newTranslateY}px)`;

        if (newTranslateY > window.innerHeight * 0.40) {
            const progress = Math.max(0, Math.min(1, (newTranslateY - window.innerHeight * 0.40) / (window.innerHeight * 0.52)));
            overlay.style.backgroundColor = `rgba(0, 0, 0, ${0.45 * (1 - progress)})`;
        }
    }

    function onTouchEnd(e) {
        if (!isDragging) return;
        isDragging = false;

        detailSidebar.style.transition = "";
        overlay.style.backgroundColor = "";

        const deltaY = currentY - startY;
        const viewportHeight = window.innerHeight;

        if (startTranslateY === 0) {
            if (deltaY > 100) {
                if (deltaY > viewportHeight * 0.35) {
                    closeDetailSidebarMobile();
                } else {
                    detailSidebar.classList.remove("expanded");
                    detailSidebar.classList.add("collapsed");
                    detailSidebar.style.transform = "";
                }
            } else {
                detailSidebar.classList.add("expanded");
                detailSidebar.classList.remove("collapsed");
                detailSidebar.style.transform = "";
            }
        } else {
            if (deltaY < -60) {
                detailSidebar.classList.add("expanded");
                detailSidebar.classList.remove("collapsed");
                detailSidebar.style.transform = "";
            } else if (deltaY > 100) {
                closeDetailSidebarMobile();
            } else {
                detailSidebar.classList.remove("expanded");
                detailSidebar.classList.add("collapsed");
                detailSidebar.style.transform = "";
            }
        }
    }

    dragHandleContainer.addEventListener("touchstart", onTouchStart, { passive: true });
    dragHandleContainer.addEventListener("touchmove", onTouchMove, { passive: true });
    dragHandleContainer.addEventListener("touchend", onTouchEnd);

    const titleBlock = detailSidebar.querySelector(".detail-title-block");
    if (titleBlock) {
        titleBlock.addEventListener("touchstart", onTouchStart, { passive: true });
        titleBlock.addEventListener("touchmove", onTouchMove, { passive: true });
        titleBlock.addEventListener("touchend", onTouchEnd);
    }
}

// === Управление каналами ===

// === Переменные для модального окна выбора иконки ===
let onIconPickerSelectedCallback = null;
let currentIconPickerValue = "📁";
let activeEditingPipelineIndex = null;
let activeEditingMonetizationIndex = null;

function showIconPickerModal(initialValue, onSelected) {
    currentIconPickerValue = initialValue || "📁";
    onIconPickerSelectedCallback = onSelected;

    const modal = document.getElementById("chIconPickerModal");
    const preview = document.getElementById("iconPickerPreview");
    const emojiInput = document.getElementById("iconPickerEmojiInput");
    if (!modal) return;

    function updatePreview(val) {
        if (!preview) return;
        if (val.startsWith("http") || val.startsWith("data:")) {
            preview.innerHTML = `<img src="${val}" style="width: 100%; height: 100%; object-fit: cover; border-radius: 12px;">`;
        } else {
            preview.innerHTML = `<span style="font-size: 2rem;">${val}</span>`;
        }
    }

    updatePreview(currentIconPickerValue);
    if (emojiInput) {
        emojiInput.value = (currentIconPickerValue.startsWith("http") || currentIconPickerValue.startsWith("data:")) ? "" : currentIconPickerValue;
        emojiInput.oninput = () => {
            const v = emojiInput.value.trim();
            if (v) {
                currentIconPickerValue = v;
                updatePreview(v);
            }
        };
    }

    // Быстрые эмодзи
    const quickList = document.getElementById("iconPickerQuickEmojis");
    if (quickList) {
        quickList.querySelectorAll(".quick-emoji-opt").forEach(opt => {
            opt.onclick = () => {
                currentIconPickerValue = opt.textContent.trim();
                if (emojiInput) emojiInput.value = currentIconPickerValue;
                updatePreview(currentIconPickerValue);
            };
        });
    }

    // Загрузка файла
    const uploadBtn = document.getElementById("btnIconPickerUploadFile");
    const fileInput = document.getElementById("iconPickerFileInput");
    if (uploadBtn && fileInput) {
        uploadBtn.onclick = () => fileInput.click();
        fileInput.onchange = (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (evt) => {
                try {
                    const compressed = await resizeAndCompressImage(evt.target.result, 64, 64);
                    const imgUrl = await uploadToImgBB(compressed);
                    currentIconPickerValue = imgUrl;
                    updatePreview(currentIconPickerValue);
                } catch (err) {
                    console.error("Error loading icon:", err);
                    alert("Не удалось загрузить картинку.");
                }
            };
            reader.readAsDataURL(file);
        };
    }

    const btnConfirm = document.getElementById("btnIconPickerConfirm");
    if (btnConfirm) {
        btnConfirm.onclick = () => {
            modal.style.display = "none";
            if (onIconPickerSelectedCallback) {
                onIconPickerSelectedCallback(currentIconPickerValue);
            }
        };
    }

    const btnClose = document.getElementById("btnIconPickerClose");
    const btnCancel = document.getElementById("btnIconPickerCancel");
    [btnClose, btnCancel].forEach(b => {
        if (b) b.onclick = () => { modal.style.display = "none"; };
    });

    modal.style.display = "flex";
}

// === Контекстное меню ПКМ для элементов страницы канала (пайплайны, монетизация, цели) ===
let currentChannelContextMenuTarget = null;

function showChannelItemContextMenu(e, type, channelId, itemIndex) {
    e.preventDefault();
    e.stopPropagation();

    currentChannelContextMenuTarget = { type, channelId, index: itemIndex };

    const menu = document.getElementById("channelItemContextMenu");
    if (!menu) return;

    menu.style.display = "flex";

    const x = e.clientX;
    const y = e.clientY;
    const menuWidth = 170;
    const menuHeight = 90;

    const posX = (x + menuWidth > window.innerWidth) ? (window.innerWidth - menuWidth - 10) : x;
    const posY = (y + menuHeight > window.innerHeight) ? (window.innerHeight - menuHeight - 10) : y;

    menu.style.left = `${posX}px`;
    menu.style.top = `${posY}px`;
}

function hideChannelItemContextMenu() {
    const menu = document.getElementById("channelItemContextMenu");
    if (menu) menu.style.display = "none";
    currentChannelContextMenuTarget = null;
}

document.addEventListener("click", (e) => {
    const menu = document.getElementById("channelItemContextMenu");
    if (menu && menu.style.display !== "none" && !menu.contains(e.target)) {
        hideChannelItemContextMenu();
    }
});

document.addEventListener("DOMContentLoaded", () => {
    const btnEdit = document.getElementById("btnChannelItemEdit");
    const btnDelete = document.getElementById("btnChannelItemDelete");

    if (btnEdit) {
        btnEdit.addEventListener("click", () => {
            if (!currentChannelContextMenuTarget) return;
            const { type, channelId, index } = currentChannelContextMenuTarget;
            hideChannelItemContextMenu();

            if (type === "pipeline") {
                openPipelineEditModal(channelId, index);
            } else if (type === "monetization") {
                openMonetizationEditModal(channelId, index);
            } else if (type === "goal") {
                openGoalEditModal(channelId, index);
            }
        });
    }

    if (btnDelete) {
        btnDelete.addEventListener("click", async () => {
            if (!currentChannelContextMenuTarget) return;
            const { type, channelId, index } = currentChannelContextMenuTarget;
            hideChannelItemContextMenu();

            const ch = channels.find(c => c.id === channelId);
            if (!ch) return;

            if (type === "pipeline") {
                const item = ch.pipelines ? ch.pipelines[index] : null;
                const confirmRes = await showCustomConfirm("Удалить пайплайн?", `Удалить пайплайн "${item ? item.name : ''}"?`);
                if (confirmRes) {
                    ch.pipelines.splice(index, 1);
                    saveChannels();
                    renderChannelPipelines(ch);
                }
            } else if (type === "monetization") {
                const item = ch.monetization ? ch.monetization[index] : null;
                const confirmRes = await showCustomConfirm("Удалить источник?", `Удалить источник монетизации "${item ? item.name : ''}"?`);
                if (confirmRes) {
                    ch.monetization.splice(index, 1);
                    saveChannels();
                    renderChannelMonetization(ch);
                }
            } else if (type === "goal") {
                const item = ch.goals ? ch.goals[index] : null;
                const confirmRes = await showCustomConfirm("Удалить цель?", `Удалить цель "${item ? item.title : ''}"?`);
                if (confirmRes) {
                    ch.goals.splice(index, 1);
                    saveChannels();
                    renderChannelGoals(ch);
                }
            }
        });
    }
});

function renderChannelPipelines(ch) {
    const container = document.getElementById("channelPagePipelinesList");
    if (!container) return;
    container.innerHTML = "";

    const pipelines = ch.pipelines || [];
    if (pipelines.length === 0) {
        container.innerHTML = `<div style="font-size: 0.85rem; color: var(--ch-text-gray); padding: 12px 0; text-align: center;">Пайплайны пока не созданы. Нажмите +, чтобы добавить шаблон или ссылку на Notion.</div>`;
        return;
    }

    pipelines.forEach((p, idx) => {
        const item = document.createElement("div");
        item.className = "channel-pipeline-item";

        let iconHtml = "";
        if (p.icon && (p.icon.startsWith("http") || p.icon.startsWith("data:"))) {
            iconHtml = `<img src="${p.icon}" alt="icon">`;
        } else {
            iconHtml = `<span>${p.icon || "📁"}</span>`;
        }

        item.innerHTML = `
            <div class="channel-pipeline-left">
                <div class="channel-pipeline-icon">${iconHtml}</div>
                <span>${escapeHtml(p.name)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
                <svg class="channel-pipeline-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="15" height="15">
                    <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
            </div>
        `;

        item.addEventListener("click", () => {
            if (p.url && p.url.trim()) {
                window.open(p.url.trim(), "_blank");
            } else {
                openPipelineEditModal(ch.id, idx);
            }
        });

        item.addEventListener("contextmenu", (e) => {
            showChannelItemContextMenu(e, "pipeline", ch.id, idx);
        });

        container.appendChild(item);
    });
}

function renderChannelMonetization(ch) {
    const container = document.getElementById("channelPageMonetizationList");
    if (!container) return;
    container.innerHTML = "";

    const monetization = ch.monetization || [];
    if (monetization.length === 0) {
        container.innerHTML = `<div style="font-size: 0.85rem; color: var(--ch-text-gray); padding: 12px 0; text-align: center;">Источники монетизации пока не добавлены. Нажмите +, чтобы создать.</div>`;
        return;
    }

    monetization.forEach((m, idx) => {
        const item = document.createElement("div");
        item.className = "channel-monetization-item";

        let iconHtml = "";
        if (m.icon && (m.icon.startsWith("http") || m.icon.startsWith("data:"))) {
            iconHtml = `<img src="${m.icon}" style="width: 24px; height: 24px; object-fit: contain; border-radius: 6px;">`;
        } else {
            iconHtml = `<span style="font-size: 1.3rem;">${m.icon || "💰"}</span>`;
        }

        const statusLabels = {
            active: "Активно",
            planned: "Планирую",
            inactive: "Пока нет"
        };
        const statusClass = m.status || "active";
        const statusText = statusLabels[statusClass] || "Активно";

        item.innerHTML = `
            <div class="channel-monetization-left">
                ${iconHtml}
                <div class="channel-monetization-info">
                    <span class="channel-monetization-title">${escapeHtml(m.name)}</span>
                    ${m.desc ? `<span class="channel-monetization-desc">${escapeHtml(m.desc)}</span>` : ""}
                </div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
                <span class="monetization-status-pill ${statusClass}">${statusText}</span>
            </div>
        `;

        item.style.cursor = "pointer";
        item.addEventListener("click", () => {
            openMonetizationEditModal(ch.id, idx);
        });

        item.addEventListener("contextmenu", (e) => {
            showChannelItemContextMenu(e, "monetization", ch.id, idx);
        });

        container.appendChild(item);
    });
}

function renderChannelGoals(ch) {
    const container = document.getElementById("channelPageGoalsList");
    if (!container) return;
    container.innerHTML = "";

    const goals = ch.goals || [];
    if (goals.length === 0) {
        container.innerHTML = `<div style="font-size: 0.85rem; color: var(--ch-text-gray); padding: 8px 0; text-align: center;">Ключевые цели не добавлены. Нажмите +, чтобы создать цель.</div>`;
        return;
    }

    goals.forEach((g, idx) => {
        const item = document.createElement("div");
        item.className = "channel-goal-item";

        item.innerHTML = `
            <div class="channel-goal-left">
                <span class="channel-goal-circle ${g.done ? "done" : ""}"></span>
                <span>${escapeHtml(g.title)}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
                ${g.metric ? `<span class="channel-goal-metric">${escapeHtml(g.metric)}</span>` : ""}
            </div>
        `;

        item.style.cursor = "pointer";
        item.addEventListener("click", () => {
            g.done = !g.done;
            saveChannels();
            renderChannelGoals(ch);
        });

        item.addEventListener("contextmenu", (e) => {
            showChannelItemContextMenu(e, "goal", ch.id, idx);
        });

        container.appendChild(item);
    });
}

function openPipelineEditModal(channelId, index = null) {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return;
    if (!ch.pipelines) ch.pipelines = [];

    activeEditingPipelineIndex = index;
    const isEdit = (index !== null && ch.pipelines[index]);
    const item = isEdit ? ch.pipelines[index] : { name: "", icon: "📁", url: "" };

    const modal = document.getElementById("chPipelineModal");
    const modalTitle = document.getElementById("chPipelineModalTitle");
    const nameInput = document.getElementById("pipelineNameInput");
    const urlInput = document.getElementById("pipelineUrlInput");
    const iconBtn = document.getElementById("btnPipelineIconSelect");
    const deleteBtn = document.getElementById("btnPipelineDelete");

    if (!modal) return;

    if (modalTitle) modalTitle.textContent = isEdit ? "Редактировать пайплайн" : "Новый пайплайн";
    if (nameInput) nameInput.value = item.name || "";
    if (urlInput) urlInput.value = item.url || "";

    let selectedIcon = item.icon || "📁";
    function updateIconBtn() {
        if (!iconBtn) return;
        if (selectedIcon.startsWith("http") || selectedIcon.startsWith("data:")) {
            iconBtn.innerHTML = `<img src="${selectedIcon}" style="width: 24px; height: 24px; object-fit: contain;">`;
        } else {
            iconBtn.innerHTML = `<span>${selectedIcon}</span>`;
        }
    }
    updateIconBtn();

    if (iconBtn) {
        iconBtn.onclick = () => {
            showIconPickerModal(selectedIcon, (newIcon) => {
                selectedIcon = newIcon;
                updateIconBtn();
            });
        };
    }

    if (deleteBtn) {
        deleteBtn.style.display = isEdit ? "block" : "none";
        deleteBtn.onclick = () => {
            ch.pipelines.splice(index, 1);
            saveChannels();
            renderChannelPipelines(ch);
            modal.style.display = "none";
        };
    }

    const saveBtn = document.getElementById("btnPipelineSave");
    if (saveBtn) {
        saveBtn.onclick = () => {
            const nameVal = nameInput.value.trim();
            if (!nameVal) {
                alert("Пожалуйста, введите название пайплайна.");
                return;
            }
            const newItem = {
                name: nameVal,
                icon: selectedIcon,
                url: urlInput ? urlInput.value.trim() : ""
            };

            if (isEdit) {
                ch.pipelines[index] = newItem;
            } else {
                ch.pipelines.push(newItem);
            }

            saveChannels();
            renderChannelPipelines(ch);
            modal.style.display = "none";
        };
    }

    const closeBtn = document.getElementById("btnPipelineModalClose");
    const cancelBtn = document.getElementById("btnPipelineCancel");
    [closeBtn, cancelBtn].forEach(b => {
        if (b) b.onclick = () => { modal.style.display = "none"; };
    });

    modal.style.display = "flex";
    if (nameInput) nameInput.focus();
}

function openMonetizationEditModal(channelId, index = null) {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return;
    if (!ch.monetization) ch.monetization = [];

    activeEditingMonetizationIndex = index;
    const isEdit = (index !== null && ch.monetization[index]);
    const item = isEdit ? ch.monetization[index] : { name: "", icon: "💰", desc: "", status: "active" };

    const modal = document.getElementById("chMonetizationModal");
    const modalTitle = document.getElementById("chMonetizationModalTitle");
    const nameInput = document.getElementById("monetizationNameInput");
    const descInput = document.getElementById("monetizationDescInput");
    const statusSelect = document.getElementById("monetizationStatusSelect");
    const iconBtn = document.getElementById("btnMonetizationIconSelect");
    const deleteBtn = document.getElementById("btnMonetizationDelete");

    if (!modal) return;

    if (modalTitle) modalTitle.textContent = isEdit ? "Редактировать источник" : "Новый источник монетизации";
    if (nameInput) nameInput.value = item.name || "";
    if (descInput) descInput.value = item.desc || "";
    if (statusSelect) statusSelect.value = item.status || "active";

    let selectedIcon = item.icon || "💰";
    function updateIconBtn() {
        if (!iconBtn) return;
        if (selectedIcon.startsWith("http") || selectedIcon.startsWith("data:")) {
            iconBtn.innerHTML = `<img src="${selectedIcon}" style="width: 24px; height: 24px; object-fit: contain;">`;
        } else {
            iconBtn.innerHTML = `<span>${selectedIcon}</span>`;
        }
    }
    updateIconBtn();

    if (iconBtn) {
        iconBtn.onclick = () => {
            showIconPickerModal(selectedIcon, (newIcon) => {
                selectedIcon = newIcon;
                updateIconBtn();
            });
        };
    }

    if (deleteBtn) {
        deleteBtn.style.display = isEdit ? "block" : "none";
        deleteBtn.onclick = () => {
            ch.monetization.splice(index, 1);
            saveChannels();
            renderChannelMonetization(ch);
            modal.style.display = "none";
        };
    }

    const saveBtn = document.getElementById("btnMonetizationSave");
    if (saveBtn) {
        saveBtn.onclick = () => {
            const nameVal = nameInput.value.trim();
            if (!nameVal) {
                alert("Пожалуйста, введите название источника монетизации.");
                return;
            }
            const newItem = {
                name: nameVal,
                icon: selectedIcon,
                desc: descInput ? descInput.value.trim() : "",
                status: statusSelect ? statusSelect.value : "active"
            };

            if (isEdit) {
                ch.monetization[index] = newItem;
            } else {
                ch.monetization.push(newItem);
            }

            saveChannels();
            renderChannelMonetization(ch);
            modal.style.display = "none";
        };
    }

    const closeBtn = document.getElementById("btnMonetizationModalClose");
    const cancelBtn = document.getElementById("btnMonetizationCancel");
    [closeBtn, cancelBtn].forEach(b => {
        if (b) b.onclick = () => { modal.style.display = "none"; };
    });

    modal.style.display = "flex";
    if (nameInput) nameInput.focus();
}

function openGoalEditModal(channelId, index = null) {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return;
    if (!ch.goals) ch.goals = [];

    const isEdit = (index !== null && ch.goals[index]);
    const item = isEdit ? ch.goals[index] : { title: "", metric: "", done: false };

    const modal = document.getElementById("chGoalModal");
    const modalTitle = document.getElementById("chGoalModalTitle");
    const titleInput = document.getElementById("goalTitleInput");
    const metricInput = document.getElementById("goalMetricInput");
    const deleteBtn = document.getElementById("btnGoalDelete");
    const saveBtn = document.getElementById("btnGoalSave");
    const cancelBtn = document.getElementById("btnGoalCancel");
    const closeBtn = document.getElementById("btnGoalModalClose");

    if (!modal) return;

    if (modalTitle) modalTitle.textContent = isEdit ? "Редактировать цель" : "Новая цель";
    if (titleInput) titleInput.value = item.title || "";
    if (metricInput) metricInput.value = item.metric || "";

    if (deleteBtn) {
        deleteBtn.style.display = isEdit ? "block" : "none";
        deleteBtn.onclick = () => {
            ch.goals.splice(index, 1);
            saveChannels();
            renderChannelGoals(ch);
            modal.style.display = "none";
        };
    }

    if (saveBtn) {
        saveBtn.onclick = () => {
            const titleVal = titleInput ? titleInput.value.trim() : "";
            if (!titleVal) {
                alert("Пожалуйста, введите название цели.");
                return;
            }
            const newItem = {
                title: titleVal,
                metric: metricInput ? metricInput.value.trim() : "",
                done: isEdit ? item.done : false
            };

            if (isEdit) {
                ch.goals[index] = newItem;
            } else {
                ch.goals.push(newItem);
            }

            saveChannels();
            renderChannelGoals(ch);
            modal.style.display = "none";
        };
    }

    const closeModal = () => { modal.style.display = "none"; };
    if (closeBtn) closeBtn.onclick = closeModal;
    if (cancelBtn) cancelBtn.onclick = closeModal;

    modal.style.display = "flex";
    if (titleInput) titleInput.focus();
}

function openChannelSpecificSettingsModal(channelId) {
    // Модальное окно настроек канала удалено — сразу открываем доску канала
    openChannelWhiteboardModal(channelId);
}

function openChannelPage(channelId, updateHash = false) {
    // Вместо модального окна канала с баннером сразу открываем доску канала
    openChannelWhiteboardModal(channelId);
}

function closeChannelPage(updateHash = true) {
    // Страница канала больше не используется
}

function renderChannelSwitcher() {
    const row = document.getElementById("channelsSwitcherRow");
    const headerChannelsWrap = document.getElementById("chHeaderChannels");
    if (!row) return;
    row.innerHTML = "";

    const visibleChannels = (channels || []).filter(ch => !ch.hidden);
    const hasVideosWithoutChannel = videos.some(v => !v.deleted && (!v.channelId || !channels.some(ch => ch.id === v.channelId)));

    if (visibleChannels.length === 0 && !hasVideosWithoutChannel) {
        row.style.display = "none";
        if (headerChannelsWrap) headerChannelsWrap.style.display = "none";
        return;
    }
    row.style.display = "flex";
    if (headerChannelsWrap) headerChannelsWrap.style.display = "block";

    // Если текущий выбранный канал стал скрытым или не найден среди видимых
    if (currentChannelId && currentChannelId !== "no_channel") {
        const isCurrentVisible = visibleChannels.some(ch => ch.id === currentChannelId);
        if (!isCurrentVisible) {
            currentChannelId = visibleChannels[0] ? visibleChannels[0].id : (hasVideosWithoutChannel ? "no_channel" : null);
            localStorage.setItem("creatorhub_current_channel_id", currentChannelId || "");
            updateHashRoute(currentFilter, currentChannelId);
        }
    } else if (!currentChannelId && visibleChannels.length > 0) {
        currentChannelId = visibleChannels[0].id;
        localStorage.setItem("creatorhub_current_channel_id", currentChannelId);
        updateHashRoute(currentFilter, currentChannelId);
    }

    visibleChannels.forEach(ch => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "channel-pill-btn" + (ch.id === currentChannelId ? " active" : "");
        btn.setAttribute("data-channel-id", ch.id);

        // Обертка для аватарки канала, клик по которой сразу открывает доску канала
        const avatarWrap = document.createElement("span");
        avatarWrap.className = "channel-pill-avatar-wrap";
        avatarWrap.title = `Открыть доску: ${ch.name}`;

        if (ch.avatarUrl) {
            const img = document.createElement("img");
            img.src = ch.avatarUrl;
            img.className = "channel-pill-avatar";
            avatarWrap.appendChild(img);
        } else {
            const placeholder = document.createElement("div");
            placeholder.className = "channel-pill-avatar-placeholder";
            placeholder.textContent = ch.name ? ch.name.charAt(0) : "?";
            avatarWrap.appendChild(placeholder);
        }

        // Оверлей стрелки ↗ при наведении на аватар
        const hoverOverlay = document.createElement("span");
        hoverOverlay.className = "channel-pill-avatar-hover-overlay";
        hoverOverlay.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="13" height="13">
                <line x1="7" y1="17" x2="17" y2="7"></line>
                <polyline points="7 7 17 7 17 17"></polyline>
            </svg>
        `;
        avatarWrap.appendChild(hoverOverlay);

        avatarWrap.addEventListener("click", (e) => {
            e.stopPropagation();
            openChannelWhiteboardModal(ch.id);
        });

        btn.appendChild(avatarWrap);

        const nameSpan = document.createElement("span");
        nameSpan.textContent = ch.name;
        btn.appendChild(nameSpan);

        // Расчет количества видео в канале
        const count = videos.filter(v => !v.deleted && v.channelId === ch.id).length;

        const countSpan = document.createElement("span");
        countSpan.className = "channel-pill-count";
        countSpan.textContent = count;
        btn.appendChild(countSpan);

        btn.addEventListener("click", () => {
            currentChannelId = ch.id;
            localStorage.setItem("creatorhub_current_channel_id", ch.id);
            updateHashRoute(currentFilter, ch.id);

            row.querySelectorAll(".channel-pill-btn").forEach(b => {
                b.classList.toggle("active", b.getAttribute("data-channel-id") === ch.id);
            });

            renderVideosList();
            updateStatsCounters();
        });

        row.appendChild(btn);
    });

    // Добавляем вкладку "Без канала", только если есть видео без привязанного канала
    if (hasVideosWithoutChannel) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "channel-pill-btn" + (currentChannelId === "no_channel" ? " active" : "");
        btn.setAttribute("data-channel-id", "no_channel");

        const placeholder = document.createElement("div");
        placeholder.className = "channel-pill-avatar-placeholder";
        placeholder.textContent = "?";
        btn.appendChild(placeholder);

        const nameSpan = document.createElement("span");
        nameSpan.textContent = "Без канала";
        btn.appendChild(nameSpan);

        // Расчет количества видео без канала
        const count = videos.filter(v => !v.deleted && (!v.channelId || !channels.some(ch => ch.id === v.channelId))).length;
        const countSpan = document.createElement("span");
        countSpan.className = "channel-pill-count";
        countSpan.textContent = count;
        btn.appendChild(countSpan);

        btn.addEventListener("click", () => {
            currentChannelId = "no_channel";
            localStorage.setItem("creatorhub_current_channel_id", "no_channel");
            updateHashRoute(currentFilter, "no_channel");

            row.querySelectorAll(".channel-pill-btn").forEach(b => {
                b.classList.toggle("active", b.getAttribute("data-channel-id") === "no_channel");
            });

            renderVideosList();
            updateStatsCounters();
        });

        row.appendChild(btn);
    }
}

let draggedChannelItem = null;
let touchDraggedChannelItem = null;

function getDragAfterChannelElement(container, y) {
    const draggableElements = [
        ...container.querySelectorAll(".channel-settings-item:not(.dragging), #channelsHiddenDivider, #channelsHiddenEmptyDropzone")
    ];
    return draggableElements.reduce((closest, child) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) {
            return { offset: offset, element: child };
        } else {
            return closest;
        }
    }, { offset: Number.NEGATIVE_INFINITY }).element;
}

function applyNewChannelsOrder() {
    const container = document.getElementById("settingsChannelsList");
    if (!container) return;

    let isBelowDivider = false;
    const newOrderedChannels = [];
    let stateChanged = false;

    for (const child of container.children) {
        if (child.id === "channelsHiddenDivider") {
            isBelowDivider = true;
        } else if (child.classList && child.classList.contains("channel-settings-item")) {
            const chId = child.getAttribute("data-channel-id");
            const ch = channels.find(c => c.id === chId);
            if (ch) {
                if (Boolean(ch.hidden) !== isBelowDivider) {
                    ch.hidden = isBelowDivider;
                    stateChanged = true;
                }
                newOrderedChannels.push(ch);
            }
        }
    }

    if (newOrderedChannels.length > 0) {
        const orderChanged = newOrderedChannels.some((c, i) => c.id !== channels[i]?.id);
        if (orderChanged || stateChanged) {
            // Если скрыли канал, который сейчас был активным на главной странице
            const currentActive = channels.find(c => c.id === currentChannelId);
            if (currentActive && currentActive.hidden) {
                const firstVisible = newOrderedChannels.find(c => !c.hidden);
                if (firstVisible) {
                    currentChannelId = firstVisible.id;
                } else {
                    const hasNoChannelVideos = videos.some(v => !v.deleted && (!v.channelId || !channels.some(ch => ch.id === v.channelId)));
                    currentChannelId = hasNoChannelVideos ? "no_channel" : null;
                }
                localStorage.setItem("creatorhub_current_channel_id", currentChannelId || "");
                updateHashRoute(currentFilter, currentChannelId);
            } else if (!currentChannelId || currentChannelId === "no_channel") {
                const firstVisible = newOrderedChannels.find(c => !c.hidden);
                if (firstVisible) {
                    currentChannelId = firstVisible.id;
                    localStorage.setItem("creatorhub_current_channel_id", currentChannelId);
                    updateHashRoute(currentFilter, currentChannelId);
                }
            }

            channels = newOrderedChannels;
            saveChannels();
            renderChannelSwitcher();
            renderSettingsChannels();
            renderVideosList();
            updateStatsCounters();
        } else {
            renderSettingsChannels();
        }
    }
}

function createChannelSettingsItem(ch, container) {
    const item = document.createElement("div");
    item.className = "channel-settings-item" + (ch.hidden ? " is-hidden" : "");
    item.setAttribute("data-channel-id", ch.id);
    item.setAttribute("draggable", "true");
    item.style.display = "flex";
    item.style.alignItems = "center";
    item.style.justifyContent = "space-between";
    item.style.padding = "6px 12px";
    item.style.border = "1px solid var(--ch-border)";
    item.style.borderRadius = "10px";
    item.style.backgroundColor = "var(--ch-bg)";

    // HTML5 Drag and Drop события для элемента
    item.addEventListener("dragstart", (e) => {
        if (e.target.closest("input, button, .channel-avatar-edit-wrapper")) {
            e.preventDefault();
            return;
        }
        draggedChannelItem = item;
        item.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", ch.id);
    });

    item.addEventListener("dragend", () => {
        item.classList.remove("dragging");
        draggedChannelItem = null;
        applyNewChannelsOrder();
    });

    const avatarWrapper = document.createElement("div");
    avatarWrapper.className = "channel-avatar-edit-wrapper";
    avatarWrapper.style.position = "relative";
    avatarWrapper.style.width = "32px";
    avatarWrapper.style.height = "32px";
    avatarWrapper.style.borderRadius = "50%";
    avatarWrapper.style.overflow = "hidden";
    avatarWrapper.style.cursor = "pointer";
    avatarWrapper.style.border = "1px solid var(--ch-border)";
    avatarWrapper.style.flexShrink = "0";

    if (ch.avatarUrl) {
        const img = document.createElement("img");
        img.src = ch.avatarUrl;
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        avatarWrapper.appendChild(img);
    } else {
        const placeholder = document.createElement("div");
        placeholder.className = "channel-pill-avatar-placeholder";
        placeholder.style.width = "100%";
        placeholder.style.height = "100%";
        placeholder.style.display = "flex";
        placeholder.style.alignItems = "center";
        placeholder.style.justifyContent = "center";
        placeholder.style.fontSize = "0.82rem";
        placeholder.textContent = ch.name ? ch.name.charAt(0) : "?";
        avatarWrapper.appendChild(placeholder);
    }

    const overlay = document.createElement("div");
    overlay.className = "channel-avatar-overlay";
    overlay.style.position = "absolute";
    overlay.style.inset = "0";
    overlay.style.background = "rgba(0,0,0,0.5)";
    overlay.style.display = "flex";
    overlay.style.alignItems = "center";
    overlay.style.justifyContent = "center";
    overlay.style.opacity = "0";
    overlay.style.transition = "opacity 0.2s";
    overlay.style.color = "#ffffff";
    overlay.style.fontSize = "0.68rem";
    overlay.style.fontWeight = "600";
    overlay.textContent = "Изменить";
    avatarWrapper.appendChild(overlay);

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.style.display = "none";
    avatarWrapper.appendChild(fileInput);

    avatarWrapper.addEventListener("click", () => {
        fileInput.click();
    });

    fileInput.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async function (evt) {
            try {
                overlay.style.opacity = "1";
                overlay.textContent = "Загрузка...";

                // 1. Сжатие и кроп до 128x128
                const compressedBase64 = await resizeAndCompressImage(evt.target.result, 128, 128);

                // 2. Загрузка на ImgBB
                const imgUrl = await uploadToImgBB(compressedBase64);

                ch.avatarUrl = imgUrl;
                saveChannels();
                renderSettingsChannels();
                renderChannelSwitcher();
                renderVideosList();
            } catch (err) {
                console.error("Ошибка загрузки аватара:", err);
                alert("Не удалось загрузить аватарку. Попробуйте еще раз.");
            } finally {
                overlay.style.opacity = "";
                overlay.textContent = "Изменить";
            }
        };
        reader.readAsDataURL(file);
    });

    const leftWrap = document.createElement("div");
    leftWrap.style.display = "flex";
    leftWrap.style.alignItems = "center";
    leftWrap.style.gap = "10px";
    leftWrap.style.flexGrow = "1";
    leftWrap.style.marginRight = "10px";

    const dragHandle = document.createElement("div");
    dragHandle.className = "channel-drag-handle";
    dragHandle.title = "Перетащите, чтобы изменить порядок";
    dragHandle.setAttribute("aria-label", "Перетащить канал");
    dragHandle.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="9" cy="5" r="1.6"></circle>
                <circle cx="15" cy="5" r="1.6"></circle>
                <circle cx="9" cy="12" r="1.6"></circle>
                <circle cx="15" cy="12" r="1.6"></circle>
                <circle cx="9" cy="19" r="1.6"></circle>
                <circle cx="15" cy="19" r="1.6"></circle>
            </svg>
        `;

    // Touch-события для сенсорных устройств
    dragHandle.addEventListener("touchstart", (e) => {
        touchDraggedChannelItem = item;
        item.classList.add("dragging");
    }, { passive: true });

    dragHandle.addEventListener("touchmove", (e) => {
        if (!touchDraggedChannelItem) return;
        const touch = e.touches[0];
        if (!touch) return;
        const afterElement = getDragAfterChannelElement(container, touch.clientY);
        if (afterElement) {
            container.insertBefore(touchDraggedChannelItem, afterElement);
        } else {
            container.appendChild(touchDraggedChannelItem);
        }
    }, { passive: true });

    dragHandle.addEventListener("touchend", () => {
        if (touchDraggedChannelItem) {
            touchDraggedChannelItem.classList.remove("dragging");
            touchDraggedChannelItem = null;
            applyNewChannelsOrder();
        }
    });

    leftWrap.appendChild(dragHandle);
    leftWrap.appendChild(avatarWrapper);

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "channel-item-name-input";
    nameInput.value = ch.name;
    nameInput.placeholder = "Название канала";
    nameInput.style.border = "1px solid transparent";
    nameInput.style.background = "transparent";
    nameInput.style.fontFamily = "inherit";
    nameInput.style.fontSize = "0.9rem";
    nameInput.style.fontWeight = "600";
    nameInput.style.color = "var(--ch-text-dark)";
    nameInput.style.padding = "4px 8px";
    nameInput.style.borderRadius = "8px";
    nameInput.style.flexGrow = "1";
    nameInput.style.transition = "all 0.2s";

    leftWrap.appendChild(nameInput);

    if (ch.hidden) {
        const hiddenBadge = document.createElement("span");
        hiddenBadge.className = "channel-hidden-badge";
        hiddenBadge.textContent = "Скрыт";
        hiddenBadge.style.fontSize = "0.68rem";
        hiddenBadge.style.fontWeight = "600";
        hiddenBadge.style.padding = "1px 6px";
        hiddenBadge.style.borderRadius = "6px";
        hiddenBadge.style.backgroundColor = "rgba(148, 163, 184, 0.15)";
        hiddenBadge.style.color = "var(--ch-text-gray)";
        hiddenBadge.style.marginLeft = "4px";
        hiddenBadge.style.flexShrink = "0";
        leftWrap.appendChild(hiddenBadge);
    }

    item.appendChild(leftWrap);

    const actionsWrap = document.createElement("div");
    actionsWrap.style.display = "flex";
    actionsWrap.style.alignItems = "center";
    actionsWrap.style.gap = "4px";

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "btn-save-channel-name";
    saveBtn.textContent = "Сохранить";
    saveBtn.style.display = "none";
    saveBtn.style.background = "var(--ch-purple)";
    saveBtn.style.color = "#ffffff";
    saveBtn.style.border = "none";
    saveBtn.style.padding = "5px 10px";
    saveBtn.style.borderRadius = "8px";
    saveBtn.style.fontSize = "0.8rem";
    saveBtn.style.fontWeight = "600";
    saveBtn.style.cursor = "pointer";
    actionsWrap.appendChild(saveBtn);

    nameInput.addEventListener("input", () => {
        saveBtn.style.display = "inline-block";
    });

    saveBtn.addEventListener("click", () => {
        ch.name = nameInput.value.trim() || "Без названия";
        if (ch.whiteboardId) {
            syncChannelWhiteboardTitle(ch.id, `Доска: ${ch.name}`);
        }
        saveChannels();
        renderSettingsChannels();
        renderChannelSwitcher();
    });

    // Кнопка видимости канала (глазик)
    const visibilityBtn = document.createElement("button");
    visibilityBtn.type = "button";
    visibilityBtn.className = "btn-toggle-channel-visibility" + (ch.hidden ? " is-hidden" : "");
    visibilityBtn.title = ch.hidden ? "Показать канал на главной" : "Скрыть канал с главной (в архив)";
    visibilityBtn.setAttribute("aria-label", visibilityBtn.title);

    if (ch.hidden) {
        // Перечеркнутый глазик (скрыт)
        visibilityBtn.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                <line x1="1" y1="1" x2="23" y2="23"></line>
            </svg>`;
    } else {
        // Открытый глазик (видим)
        visibilityBtn.innerHTML = `
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>`;
    }

    visibilityBtn.addEventListener("click", () => {
        ch.hidden = !ch.hidden;

        // Если скрыли канал, который сейчас был активным на главной странице
        if (ch.hidden && currentChannelId === ch.id) {
            const firstVisible = channels.find(c => !c.hidden);
            if (firstVisible) {
                currentChannelId = firstVisible.id;
            } else {
                const hasNoChannelVideos = videos.some(v => !v.deleted && (!v.channelId || !channels.some(ch => ch.id === v.channelId)));
                currentChannelId = hasNoChannelVideos ? "no_channel" : null;
            }
            localStorage.setItem("creatorhub_current_channel_id", currentChannelId || "");
            updateHashRoute(currentFilter, currentChannelId);
        } else if (!ch.hidden && (!currentChannelId || currentChannelId === "no_channel")) {
            const visibleList = channels.filter(c => !c.hidden);
            if (visibleList.length === 1) {
                currentChannelId = ch.id;
                localStorage.setItem("creatorhub_current_channel_id", currentChannelId);
                updateHashRoute(currentFilter, currentChannelId);
            }
        }

        saveChannels();
        renderSettingsChannels();
        renderChannelSwitcher();
        renderVideosList();
        updateStatsCounters();
    });

    actionsWrap.appendChild(visibilityBtn);

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn-delete-channel";
    deleteBtn.title = "Удалить канал";
    deleteBtn.style.background = "none";
    deleteBtn.style.border = "none";
    deleteBtn.style.color = "#dc2626";
    deleteBtn.style.padding = "4px";
    deleteBtn.style.cursor = "pointer";
    deleteBtn.style.display = "flex";
    deleteBtn.style.alignItems = "center";
    deleteBtn.style.borderRadius = "8px";
    deleteBtn.style.transition = "background-color 0.2s";

    deleteBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
    `;
    actionsWrap.appendChild(deleteBtn);

    deleteBtn.addEventListener("click", async () => {
        const result = await showCustomConfirm(
            "Удалить канал?",
            `Вы действительно хотите удалить канал "${ch.name}"? Выберите вариант обработки видео этого канала:`,
            [
                { text: "Оставить видео без канала", val: "keep", style: { background: "var(--ch-purple)", borderColor: "var(--ch-purple)" } },
                { text: "Удалить канал и все его видео", val: "delete", style: { background: "#dc2626", borderColor: "#dc2626" } },
                { text: "Отмена", val: "cancel", type: "cancel" }
            ]
        );

        if (result === "cancel" || !result) return;

        const idx = channels.findIndex(c => c.id === ch.id);
        if (idx !== -1) {
            channels.splice(idx, 1);
        }
        if (currentChannelId === ch.id) {
            const firstVisible = channels.find(c => !c.hidden);
            currentChannelId = firstVisible ? firstVisible.id : null;
            localStorage.setItem("creatorhub_current_channel_id", currentChannelId || "");
            updateHashRoute(currentFilter, currentChannelId);
        }

        // Обработка видео в канале
        if (result === "delete") {
            const videosToDelete = videos.filter(v => v.channelId === ch.id);
            for (const v of videosToDelete) {
                v.deleted = true;
                v.deletedAt = new Date().toISOString();
                if (currentUid && db) {
                    try {
                        await updateDoc(doc(db, "users", currentUid, "videos", v.id), {
                            deleted: true,
                            deletedAt: serverTimestamp()
                        });
                    } catch (e) {
                        console.error("Error updating deleted status:", e);
                    }
                }
            }
            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }
        } else if (result === "keep") {
            const videosToKeep = videos.filter(v => v.channelId === ch.id);
            for (const v of videosToKeep) {
                v.channelId = "";
                if (currentUid && db) {
                    try {
                        await updateDoc(doc(db, "users", currentUid, "videos", v.id), {
                            channelId: ""
                        });
                    } catch (e) {
                        console.error("Error updating channelId:", e);
                    }
                }
            }
            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }
        }

        saveChannels();
        renderSettingsChannels();
        renderChannelSwitcher();
        renderVideosList();
        updateStatsCounters();
    });

    item.appendChild(actionsWrap);
    return item;
}

function renderSettingsChannels() {
    const container = document.getElementById("settingsChannelsList");
    if (!container) return;
    container.innerHTML = "";

    if (!container._channelsDndInit) {
        container._channelsDndInit = true;
        container.addEventListener("dragover", (e) => {
            e.preventDefault();
            if (!draggedChannelItem) return;
            e.dataTransfer.dropEffect = "move";
            const afterElement = getDragAfterChannelElement(container, e.clientY);
            if (afterElement) {
                container.insertBefore(draggedChannelItem, afterElement);
            } else {
                container.appendChild(draggedChannelItem);
            }
        });

        container.addEventListener("drop", (e) => {
            e.preventDefault();
            applyNewChannelsOrder();
        });
    }

    const visibleChannels = channels.filter(c => !c.hidden);
    const hiddenChannels = channels.filter(c => c.hidden);

    // 1. Активные каналы
    visibleChannels.forEach(ch => {
        const item = createChannelSettingsItem(ch, container);
        container.appendChild(item);
    });

    if (visibleChannels.length === 0) {
        const emptyVisible = document.createElement("div");
        emptyVisible.className = "channels-empty-notice";
        emptyVisible.style.padding = "10px";
        emptyVisible.style.fontSize = "0.82rem";
        emptyVisible.style.color = "var(--ch-text-gray)";
        emptyVisible.style.textAlign = "center";
        emptyVisible.style.borderRadius = "10px";
        emptyVisible.style.border = "1.5px dashed var(--ch-border)";
        emptyVisible.textContent = "Нет активных каналов. Перетащите канал сюда снизу.";
        container.appendChild(emptyVisible);
    }

    // 2. Разделитель: Скрытые каналы
    const divider = document.createElement("div");
    divider.className = "channels-hidden-divider";
    divider.id = "channelsHiddenDivider";
    divider.style.display = "flex";
    divider.style.alignItems = "center";
    divider.style.gap = "10px";
    divider.style.margin = "10px 0 4px 0";
    divider.style.padding = "4px 2px";
    divider.style.userSelect = "none";

    divider.innerHTML = `
            <div style="flex: 1; height: 1px; background: var(--ch-border);"></div>
            <div style="display: flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 600; color: var(--ch-text-gray); text-transform: uppercase; letter-spacing: 0.4px;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                    <line x1="1" y1="1" x2="23" y2="23"></line>
                </svg>
                <span>Скрытые каналы</span>
                <span style="font-size: 0.72rem; padding: 1px 7px; border-radius: 8px; background: rgba(148, 163, 184, 0.18); font-weight: 700; color: var(--ch-text-gray);">${hiddenChannels.length}</span>
            </div>
            <div style="flex: 1; height: 1px; background: var(--ch-border);"></div>
        `;
    container.appendChild(divider);

    // 3. Скрытые каналы
    hiddenChannels.forEach(ch => {
        const item = createChannelSettingsItem(ch, container);
        container.appendChild(item);
    });

    if (hiddenChannels.length === 0) {
        const emptyDropzone = document.createElement("div");
        emptyDropzone.id = "channelsHiddenEmptyDropzone";
        emptyDropzone.style.padding = "10px";
        emptyDropzone.style.fontSize = "0.8rem";
        emptyDropzone.style.color = "var(--ch-text-gray)";
        emptyDropzone.style.textAlign = "center";
        emptyDropzone.style.borderRadius = "10px";
        emptyDropzone.style.border = "1.5px dashed var(--ch-border)";
        emptyDropzone.style.userSelect = "none";
        emptyDropzone.textContent = "Перетащите канал сюда, чтобы скрыть";
        container.appendChild(emptyDropzone);
    }
}

function saveChannels() {
    localStorage.setItem("creatorhub_channels", JSON.stringify(channels));
    if (currentUid && db) {
        updateDoc(doc(db, "users", currentUid), {
            channels: channels
        }).catch(err => console.error("Error saving channels to Firestore:", err));
    }
}

// === Инициализация событий каналов ===

function updateBulkActionsToolbar() {
    const toolbar = document.getElementById("bulkActionsToolbar");
    const countSpan = document.getElementById("bulkSelectedCount");
    const listEl = document.getElementById("videosListContainer");
    const bulkSelectAllContainer = document.getElementById("bulkSelectAllContainer");
    if (!toolbar) return;

    if (isBulkSelectionMode) {
        if (listEl) listEl.classList.add("bulk-mode");
        if (bulkSelectAllContainer) bulkSelectAllContainer.style.display = "flex";
        if (countSpan) countSpan.textContent = bulkSelectedVideoIds.length;
        toolbar.style.display = "flex";
    } else {
        if (listEl) listEl.classList.remove("bulk-mode");
        if (bulkSelectAllContainer) bulkSelectAllContainer.style.display = "none";

        bulkSelectedVideoIds = [];
        const checkboxes = document.querySelectorAll(".video-bulk-checkbox");
        checkboxes.forEach(cb => cb.checked = false);
        const bulkSelectAllCheckbox = document.getElementById("bulkSelectAllCheckbox");
        if (bulkSelectAllCheckbox) bulkSelectAllCheckbox.checked = false;

        toolbar.style.display = "none";
    }
}

document.addEventListener("DOMContentLoaded", () => {
    renderChannelSwitcher();

    const btnChannelPageBack = document.getElementById("btnChannelPageBack");
    if (btnChannelPageBack) {
        btnChannelPageBack.addEventListener("click", () => {
            closeChannelPage();
        });
    }

    const btnHeaderGear = document.getElementById("btnHeaderGear");
    if (btnHeaderGear) {
        btnHeaderGear.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openSettingsModal();
        });
    }

    const btnSettingsAddChannel = document.getElementById("btnSettingsAddChannel");
    if (btnSettingsAddChannel) {
        btnSettingsAddChannel.addEventListener("click", async (e) => {
            e.stopPropagation();
            const newName = await showCustomPrompt("Создать канал", "Название канала");
            if (newName && newName.trim()) {
                const newCh = {
                    id: "ch_" + Date.now(),
                    name: newName.trim(),
                    avatarUrl: "",
                    hidden: false
                };
                channels.push(newCh);
                if (!currentChannelId || currentChannelId === "no_channel") {
                    currentChannelId = newCh.id;
                    localStorage.setItem("creatorhub_current_channel_id", newCh.id);
                }
                saveChannels();
                renderSettingsChannels();
                renderChannelSwitcher();
                renderVideosList();
                updateStatsCounters();
            }
        });
    }

    // Слушатели массовых действий
    const bulkSelectAllCheckbox = document.getElementById("bulkSelectAllCheckbox");
    if (bulkSelectAllCheckbox) {
        bulkSelectAllCheckbox.addEventListener("change", (e) => {
            const filtered = getFilteredVideos();
            if (e.target.checked) {
                filtered.forEach(v => {
                    if (!bulkSelectedVideoIds.includes(v.id)) {
                        bulkSelectedVideoIds.push(v.id);
                    }
                });
            } else {
                const filteredIds = filtered.map(v => v.id);
                bulkSelectedVideoIds = bulkSelectedVideoIds.filter(id => !filteredIds.includes(id));
            }

            // Синхронизация всех видимых чекбоксов в списке
            const checkboxes = document.querySelectorAll(".video-bulk-checkbox");
            checkboxes.forEach(cb => {
                const id = cb.getAttribute("data-id");
                cb.checked = bulkSelectedVideoIds.includes(id);
            });

            updateBulkActionsToolbar();
        });
    }

    const btnBulkCancel = document.getElementById("btnBulkCancel");
    if (btnBulkCancel) {
        btnBulkCancel.addEventListener("click", () => {
            isBulkSelectionMode = false;
            updateBulkActionsToolbar();
            renderVideosList();
        });
    }

    const btnBulkMove = document.getElementById("btnBulkMove");
    if (btnBulkMove) {
        btnBulkMove.addEventListener("click", async () => {
            if (bulkSelectedVideoIds.length === 0) return;

            const customButtons = channels.map(ch => ({
                text: ch.name,
                val: ch.id,
                style: { background: "var(--ch-purple)", borderColor: "var(--ch-purple)" }
            }));
            customButtons.push({
                text: "Без канала",
                val: "no_channel",
                style: { background: "var(--ch-text-gray)", borderColor: "var(--ch-text-gray)" }
            });
            customButtons.push({
                text: "Отмена",
                val: "cancel",
                type: "cancel"
            });

            const targetChId = await showCustomConfirm(
                "Переместить видео",
                `Выберите целевой канал для перемещения ${bulkSelectedVideoIds.length} видео:`,
                customButtons
            );

            if (targetChId === "cancel" || !targetChId) return;

            const finalChId = targetChId === "no_channel" ? "" : targetChId;

            for (const vidId of bulkSelectedVideoIds) {
                const v = videos.find(item => item.id === vidId);
                if (v) {
                    v.channelId = finalChId;
                    if (currentUid && db) {
                        try {
                            await updateDoc(doc(db, "users", currentUid, "videos", vidId), {
                                channelId: finalChId
                            });
                        } catch (e) {
                            console.error("Error moving video in bulk:", e);
                        }
                    }
                }
            }

            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }

            isBulkSelectionMode = false;
            updateBulkActionsToolbar();
            renderVideosList();
            updateStatsCounters();
            renderChannelSwitcher();
        });
    }

    const btnBulkAddTags = document.getElementById("btnBulkAddTags");
    if (btnBulkAddTags) {
        btnBulkAddTags.addEventListener("click", async () => {
            if (bulkSelectedVideoIds.length === 0) return;

            const tagsStr = await showCustomPrompt(
                "Добавить теги",
                "Введите теги через запятую (например: Стрим, Игры):"
            );

            if (!tagsStr || !tagsStr.trim()) return;

            const newTags = tagsStr.split(",").map(t => t.trim()).filter(t => t.length > 0);
            if (newTags.length === 0) return;

            for (const vidId of bulkSelectedVideoIds) {
                const v = videos.find(item => item.id === vidId);
                if (v) {
                    if (!v.tags) v.tags = [];
                    const merged = Array.from(new Set([...v.tags, ...newTags]));
                    v.tags = merged;
                    if (currentUid && db) {
                        try {
                            await updateDoc(doc(db, "users", currentUid, "videos", vidId), {
                                tags: merged
                            });
                        } catch (e) {
                            console.error("Error bulk adding tags:", e);
                        }
                    }
                }
            }

            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }

            isBulkSelectionMode = false;
            updateBulkActionsToolbar();
            renderVideosList();
        });
    }

    const btnBulkRemoveTags = document.getElementById("btnBulkRemoveTags");
    if (btnBulkRemoveTags) {
        btnBulkRemoveTags.addEventListener("click", async () => {
            if (bulkSelectedVideoIds.length === 0) return;

            const tagsStr = await showCustomPrompt(
                "Удалить теги",
                "Введите теги через запятую для их удаления у выбранных видео:"
            );

            if (!tagsStr || !tagsStr.trim()) return;

            const tagsToRemove = tagsStr.split(",").map(t => t.trim()).filter(t => t.length > 0);
            if (tagsToRemove.length === 0) return;

            for (const vidId of bulkSelectedVideoIds) {
                const v = videos.find(item => item.id === vidId);
                if (v) {
                    if (v.tags) {
                        const filteredTags = v.tags.filter(t => !tagsToRemove.includes(t));
                        v.tags = filteredTags;
                        if (currentUid && db) {
                            try {
                                await updateDoc(doc(db, "users", currentUid, "videos", vidId), {
                                    tags: filteredTags
                                });
                            } catch (e) {
                                console.error("Error bulk removing tags:", e);
                            }
                        }
                    }
                }
            }

            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }

            isBulkSelectionMode = false;
            updateBulkActionsToolbar();
            renderVideosList();
        });
    }

    const btnBulkDelete = document.getElementById("btnBulkDelete");
    if (btnBulkDelete) {
        btnBulkDelete.addEventListener("click", async () => {
            if (bulkSelectedVideoIds.length === 0) return;

            const confirmed = await showCustomConfirm(
                "Удалить выбранные видео?",
                `Вы уверены, что хотите переместить ${bulkSelectedVideoIds.length} видео в корзину?`
            );

            if (!confirmed) return;

            const nowStr = new Date().toISOString();

            for (const vidId of bulkSelectedVideoIds) {
                const v = videos.find(item => item.id === vidId);
                if (v) {
                    v.deleted = true;
                    v.deletedAt = nowStr;
                    if (currentUid && db) {
                        try {
                            await updateDoc(doc(db, "users", currentUid, "videos", vidId), {
                                deleted: true,
                                deletedAt: serverTimestamp()
                            });
                        } catch (e) {
                            console.error("Error bulk deleting videos:", e);
                        }
                    }
                }
            }

            if (!currentUid) {
                localStorage.setItem("local_videos", JSON.stringify(videos));
            }

            isBulkSelectionMode = false;
            updateBulkActionsToolbar();
            renderVideosList();
            updateStatsCounters();
        });
    }
});

// Дополнительный вызов для инициализации при первом проходе JS
renderChannelSwitcher();

// === Вспомогательные функции кастомных диалогов ===

function showCustomConfirm(title, desc, customButtons = null) {
    return new Promise((resolve) => {
        const modal = document.getElementById("chCustomModal");
        if (!modal) {
            resolve(confirm(desc));
            return;
        }
        const titleEl = document.getElementById("chCustomModalTitle");
        const descEl = document.getElementById("chCustomModalDesc");
        const inputContainer = document.getElementById("chCustomModalInputContainer");
        const actionsContainer = document.getElementById("chCustomModalActions");

        titleEl.textContent = title;
        descEl.textContent = desc;
        descEl.style.display = "block";
        inputContainer.style.display = "none";

        modal.style.display = "flex";

        if (customButtons) {
            actionsContainer.className = "confirm-modal-actions vertical-actions";
            actionsContainer.innerHTML = "";
            customButtons.forEach(btnConfig => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.textContent = btnConfig.text;
                if (btnConfig.type === "cancel") {
                    btn.className = "confirm-btn-cancel";
                } else {
                    btn.className = "confirm-btn-danger";
                    if (btnConfig.style) {
                        Object.assign(btn.style, btnConfig.style);
                    }
                }
                btn.addEventListener("click", () => {
                    modal.style.display = "none";
                    resolve(btnConfig.val);
                });
                actionsContainer.appendChild(btn);
            });
        } else {
            actionsContainer.className = "confirm-modal-actions";
            actionsContainer.innerHTML = `
                <button class="confirm-btn-cancel" id="btnChCustomModalCancel">Отмена</button>
                <button class="confirm-btn-danger" id="btnChCustomModalConfirm">Да, удалить</button>
            `;
            const cancelBtn = document.getElementById("btnChCustomModalCancel");
            const confirmBtn = document.getElementById("btnChCustomModalConfirm");

            confirmBtn.style.background = "#dc2626";

            function cleanup() {
                modal.style.display = "none";
                cancelBtn.removeEventListener("click", onCancel);
                confirmBtn.removeEventListener("click", onConfirm);
            }

            function onCancel() {
                cleanup();
                resolve(false);
            }

            function onConfirm() {
                cleanup();
                resolve(true);
            }

            cancelBtn.addEventListener("click", onCancel);
            confirmBtn.addEventListener("click", onConfirm);
        }
    });
}

function showCustomPrompt(title, placeholder) {
    return new Promise((resolve) => {
        const modal = document.getElementById("chCustomModal");
        if (!modal) {
            resolve(prompt(title));
            return;
        }
        const titleEl = document.getElementById("chCustomModalTitle");
        const descEl = document.getElementById("chCustomModalDesc");
        const inputContainer = document.getElementById("chCustomModalInputContainer");
        const inputEl = document.getElementById("chCustomModalInput");
        const cancelBtn = document.getElementById("btnChCustomModalCancel");
        const confirmBtn = document.getElementById("btnChCustomModalConfirm");

        titleEl.textContent = title;
        descEl.style.display = "none";
        inputContainer.style.display = "block";
        inputEl.value = "";
        inputEl.placeholder = placeholder || "Введите значение...";
        confirmBtn.textContent = "Создать";
        confirmBtn.style.background = "var(--ch-purple)";

        modal.style.display = "flex";
        setTimeout(() => inputEl.focus(), 50);

        function cleanup() {
            modal.style.display = "none";
            cancelBtn.removeEventListener("click", onCancel);
            confirmBtn.removeEventListener("click", onConfirm);
        }

        function onCancel() {
            cleanup();
            resolve(null);
        }

        function onConfirm() {
            const val = inputEl.value;
            cleanup();
            resolve(val);
        }

        cancelBtn.addEventListener("click", onCancel);
        confirmBtn.addEventListener("click", onConfirm);

        inputEl.onkeydown = (e) => {
            if (e.key === "Enter") {
                onConfirm();
            }
        };
    });
}

function resizeAndCompressImage(base64Image, targetWidth = 128, targetHeight = 128) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = function () {
            const canvas = document.createElement("canvas");
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const ctx = canvas.getContext("2d");

            // Cover fit: масштабирование с заполнением без искажения пропорций
            const sourceRatio = img.width / img.height;
            const targetRatio = targetWidth / targetHeight;
            let sx = 0, sy = 0, sWidth = img.width, sHeight = img.height;

            if (sourceRatio > targetRatio) {
                sWidth = img.height * targetRatio;
                sx = (img.width - sWidth) / 2;
            } else {
                sHeight = img.width / targetRatio;
                sy = (img.height - sHeight) / 2;
            }

            ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, targetWidth, targetHeight);
            resolve(canvas.toDataURL("image/jpeg", 0.85));
        };
        img.onerror = function (err) {
            reject(err);
        };
        img.src = base64Image;
    });
}

// ========================================================
// ИНТЕГРАЦИЯ ИНТЕРАКТИВНОЙ ДОСКИ (WHITEBOARD) С ВИДЕО
// ========================================================
async function getOrCreateVideoFolder() {
    const FOLDER_NAME = "Видео";

    // 1. Проверяем в localStorage
    let localFolders = JSON.parse(localStorage.getItem('whiteboard_folders') || '[]');
    let videoFolder = localFolders.find(f => f.title === FOLDER_NAME);

    // 2. Если авторизован, проверяем также в Firestore
    if (currentUid && db) {
        try {
            const snap = await getDocs(collection(db, "users", currentUid, "whiteboard_folders"));
            let fireFolder = null;
            snap.forEach(d => {
                const data = d.data();
                if (data.title === FOLDER_NAME) {
                    fireFolder = { id: d.id, ...data };
                }
            });
            if (fireFolder) {
                videoFolder = fireFolder;
                if (!localFolders.some(f => f.id === fireFolder.id)) {
                    localFolders.push(fireFolder);
                    localStorage.setItem('whiteboard_folders', JSON.stringify(localFolders));
                }
            } else if (!videoFolder) {
                // Создаем новую папку "Видео" в Firestore
                const newFolderId = "folder_" + Math.random().toString(36).substring(2, 11);
                const newFolderData = {
                    id: newFolderId,
                    title: FOLDER_NAME,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };
                await setDoc(doc(db, "users", currentUid, "whiteboard_folders", newFolderId), newFolderData);
                localFolders.push(newFolderData);
                localStorage.setItem('whiteboard_folders', JSON.stringify(localFolders));
                return newFolderId;
            } else {
                // Есть локально, синхронизируем в Firestore
                await setDoc(doc(db, "users", currentUid, "whiteboard_folders", videoFolder.id), videoFolder);
            }
        } catch (e) {
            console.warn("Ошибка проверки папки 'Видео' в Firestore:", e);
        }
    }

    // Если оффлайн и папки еще нет
    if (!videoFolder) {
        const newFolderId = "folder_" + Math.random().toString(36).substring(2, 11);
        videoFolder = {
            id: newFolderId,
            title: FOLDER_NAME,
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        localFolders.push(videoFolder);
        localStorage.setItem('whiteboard_folders', JSON.stringify(localFolders));
    }

    return videoFolder.id;
}

async function syncAllVideoBoardsToVideoFolder() {
    try {
        const videosWithBoards = videos.filter(v => v.whiteboardId);
        const channelsWithBoards = (channels || []).filter(c => c.whiteboardId);
        if (videosWithBoards.length === 0 && channelsWithBoards.length === 0) return;

        const videoFolderId = await getOrCreateVideoFolder();
        if (!videoFolderId) return;

        // Локальная синхронизация
        const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
        let localChanged = false;
        videosWithBoards.forEach(v => {
            const b = localBoards.find(item => item.id === v.whiteboardId);
            if (b && b.folderId !== videoFolderId) {
                b.folderId = videoFolderId;
                b.updatedAt = Date.now();
                localChanged = true;
            }
        });
        channelsWithBoards.forEach(c => {
            const b = localBoards.find(item => item.id === c.whiteboardId);
            if (b && b.folderId !== videoFolderId) {
                b.folderId = videoFolderId;
                b.updatedAt = Date.now();
                localChanged = true;
            }
        });
        if (localChanged) {
            localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
        }

        // Облачная синхронизация Firestore
        if (currentUid && db) {
            videosWithBoards.forEach(async (v) => {
                try {
                    const boardRef = doc(db, "users", currentUid, "whiteboards", v.whiteboardId);
                    const snap = await getDoc(boardRef);
                    if (snap.exists() && snap.data().folderId !== videoFolderId) {
                        await updateDoc(boardRef, {
                            folderId: videoFolderId,
                            updatedAt: Date.now()
                        });
                    }
                } catch (e) { }
            });
            channelsWithBoards.forEach(async (c) => {
                try {
                    const boardRef = doc(db, "users", currentUid, "whiteboards", c.whiteboardId);
                    const snap = await getDoc(boardRef);
                    if (snap.exists() && snap.data().folderId !== videoFolderId) {
                        await updateDoc(boardRef, {
                            folderId: videoFolderId,
                            updatedAt: Date.now()
                        });
                    }
                } catch (e) { }
            });
        }
    } catch (err) {
        console.warn("Ошибка синхронизации досок видео с папкой 'Видео':", err);
    }
}

async function getOrCreateVideoWhiteboard(videoId) {
    const video = videos.find(v => v.id === videoId);
    if (!video) return null;

    const videoFolderId = await getOrCreateVideoFolder();
    let boardId = video.whiteboardId || null;

    // 1. Проверяем, существует ли уже привязанная доска
    if (boardId) {
        let boardExists = false;
        if (currentUid && db) {
            try {
                const snap = await getDoc(doc(db, "users", currentUid, "whiteboards", boardId));
                if (snap.exists()) {
                    boardExists = true;
                    const data = snap.data();
                    const updates = {};
                    if (data.title !== video.title) {
                        updates.title = video.title || "Доска видео";
                    }
                    if (data.folderId !== videoFolderId) {
                        updates.folderId = videoFolderId;
                    }
                    if (Object.keys(updates).length > 0) {
                        updates.updatedAt = Date.now();
                        updateDoc(doc(db, "users", currentUid, "whiteboards", boardId), updates).catch(() => { });
                    }
                }
            } catch (e) {
                console.warn("Ошибка проверки доски в Firestore:", e);
                boardExists = true;
            }
        } else {
            const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
            const found = localBoards.find(b => b.id === boardId);
            if (found) {
                boardExists = true;
                let changed = false;
                if (found.title !== video.title) {
                    found.title = video.title || "Доска видео";
                    changed = true;
                }
                if (found.folderId !== videoFolderId) {
                    found.folderId = videoFolderId;
                    changed = true;
                }
                if (changed) {
                    found.updatedAt = Date.now();
                    localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
                }
            }
        }
        if (boardExists) {
            return boardId;
        }
    }

    // 2. Поищем существующую доску по videoId
    if (currentUid && db) {
        try {
            const q = query(collection(db, "users", currentUid, "whiteboards"), where("videoId", "==", videoId));
            const snap = await getDocs(q);
            if (!snap.empty) {
                const foundDoc = snap.docs[0];
                const foundId = foundDoc.id;
                video.whiteboardId = foundId;
                const updates = { whiteboardId: foundId };
                updateDoc(doc(db, "users", currentUid, "videos", videoId), updates).catch(() => { });

                if (foundDoc.data().folderId !== videoFolderId) {
                    updateDoc(doc(db, "users", currentUid, "whiteboards", foundId), {
                        folderId: videoFolderId,
                        updatedAt: Date.now()
                    }).catch(() => { });
                }
                return foundId;
            }
        } catch (e) {
            console.warn("Поиск существующей доски по videoId:", e);
        }
    } else {
        const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
        const found = localBoards.find(b => b.videoId === videoId);
        if (found) {
            video.whiteboardId = found.id;
            if (found.folderId !== videoFolderId) {
                found.folderId = videoFolderId;
                found.updatedAt = Date.now();
                localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
            }
            localStorage.setItem("local_videos", JSON.stringify(videos));
            return found.id;
        }
    }

    // 3. Создаем новую доску с названием видео в папке "Видео"!
    const newBoardId = "board_" + Math.random().toString(36).substring(2, 11);
    const newBoardData = {
        id: newBoardId,
        title: video.title || "Доска видео",
        videoId: videoId,
        folderId: videoFolderId,
        width: 2400,
        height: 1600,
        createdAt: Date.now(),
        updatedAt: Date.now()
    };

    if (currentUid && db) {
        try {
            await setDoc(doc(db, "users", currentUid, "whiteboards", newBoardId), newBoardData);
        } catch (e) {
            console.error("Ошибка сохранения новой доски в Firestore:", e);
        }
    }

    // Сохраняем в localStorage для оффлайна и списка досок в whiteboard.html
    const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
    const existingIdx = localBoards.findIndex(b => b.id === newBoardId);
    if (existingIdx !== -1) {
        localBoards[existingIdx] = newBoardData;
    } else {
        localBoards.push(newBoardData);
    }
    localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));

    // Привязываем к видео
    video.whiteboardId = newBoardId;
    if (currentUid && db) {
        try {
            await updateDoc(doc(db, "users", currentUid, "videos", videoId), {
                whiteboardId: newBoardId
            });
        } catch (e) {
            console.error("Ошибка привязки whiteboardId к видео:", e);
        }
    } else {
        localStorage.setItem("local_videos", JSON.stringify(videos));
    }

    return newBoardId;
}

async function openVideoWhiteboardModal(videoId) {
    const video = videos.find(v => v.id === videoId);
    if (!video) return;

    const modal = document.getElementById('videoWhiteboardModal');
    const titleEl = document.getElementById('videoWhiteboardModalTitle');
    const openExtBtn = document.getElementById('videoWhiteboardOpenExternalBtn');
    const loader = document.getElementById('videoWhiteboardLoader');
    const iframe = document.getElementById('videoWhiteboardIframe');
    if (!modal || !iframe) return;

    titleEl.textContent = video.title ? `Доска: ${video.title}` : 'Доска видео';
    if (loader) loader.style.display = 'flex';
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    try {
        const boardId = await getOrCreateVideoWhiteboard(videoId);
        if (!boardId) {
            closeVideoWhiteboardModal();
            return;
        }

        if (openExtBtn) {
            openExtBtn.href = `whiteboard.html?id=${encodeURIComponent(boardId)}`;
        }

        iframe.onload = () => {
            if (loader) loader.style.display = 'none';
        };

        iframe.src = `whiteboard.html?id=${encodeURIComponent(boardId)}&embed=1`;
    } catch (err) {
        console.error("Ошибка при открытии доски видео:", err);
        if (loader) loader.style.display = 'none';
    }
}

function closeVideoWhiteboardModal() {
    const modal = document.getElementById('videoWhiteboardModal');
    const iframe = document.getElementById('videoWhiteboardIframe');
    if (modal) modal.style.display = 'none';
    if (iframe) iframe.src = 'about:blank';
    document.body.style.overflow = '';
}

function syncVideoWhiteboardTitle(videoId, newTitle) {
    if (!videoId || !newTitle) return;
    const video = videos.find(v => v.id === videoId);
    if (!video || !video.whiteboardId) return;

    const boardId = video.whiteboardId;
    if (currentUid && db) {
        updateDoc(doc(db, "users", currentUid, "whiteboards", boardId), {
            title: newTitle,
            updatedAt: Date.now()
        }).catch(() => { });
    }

    const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
    const idx = localBoards.findIndex(b => b.id === boardId);
    if (idx !== -1) {
        localBoards[idx].title = newTitle;
        localBoards[idx].updatedAt = Date.now();
        localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
    }
}

async function getOrCreateChannelWhiteboard(channelId) {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return null;

    const videoFolderId = await getOrCreateVideoFolder();
    let boardId = ch.whiteboardId || null;
    const boardTitle = ch.name ? `Доска: ${ch.name}` : "Доска канала";

    // 1. Проверяем, существует ли уже привязанная доска
    if (boardId) {
        let boardExists = false;
        if (currentUid && db) {
            try {
                const snap = await getDoc(doc(db, "users", currentUid, "whiteboards", boardId));
                if (snap.exists()) {
                    boardExists = true;
                    const data = snap.data();
                    const updates = {};
                    if (data.title !== boardTitle) {
                        updates.title = boardTitle;
                    }
                    if (data.folderId !== videoFolderId) {
                        updates.folderId = videoFolderId;
                    }
                    if (Object.keys(updates).length > 0) {
                        updates.updatedAt = Date.now();
                        updateDoc(doc(db, "users", currentUid, "whiteboards", boardId), updates).catch(() => { });
                    }
                }
            } catch (e) {
                console.warn("Ошибка проверки доски канала в Firestore:", e);
                boardExists = true;
            }
        } else {
            const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
            const found = localBoards.find(b => b.id === boardId);
            if (found) {
                boardExists = true;
                let changed = false;
                if (found.title !== boardTitle) {
                    found.title = boardTitle;
                    changed = true;
                }
                if (found.folderId !== videoFolderId) {
                    found.folderId = videoFolderId;
                    changed = true;
                }
                if (changed) {
                    found.updatedAt = Date.now();
                    localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
                }
            }
        }
        if (boardExists) {
            return boardId;
        }
    }

    // 2. Поищем существующую доску по channelId
    if (currentUid && db) {
        try {
            const q = query(collection(db, "users", currentUid, "whiteboards"), where("channelId", "==", channelId));
            const snap = await getDocs(q);
            if (!snap.empty) {
                const foundDoc = snap.docs[0];
                const foundId = foundDoc.id;
                ch.whiteboardId = foundId;
                saveChannels();

                if (foundDoc.data().folderId !== videoFolderId || foundDoc.data().title !== boardTitle) {
                    updateDoc(doc(db, "users", currentUid, "whiteboards", foundId), {
                        folderId: videoFolderId,
                        title: boardTitle,
                        updatedAt: Date.now()
                    }).catch(() => { });
                }
                return foundId;
            }
        } catch (e) {
            console.warn("Поиск существующей доски по channelId:", e);
        }
    } else {
        const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
        const found = localBoards.find(b => b.channelId === channelId);
        if (found) {
            ch.whiteboardId = found.id;
            saveChannels();
            let changed = false;
            if (found.folderId !== videoFolderId) {
                found.folderId = videoFolderId;
                changed = true;
            }
            if (found.title !== boardTitle) {
                found.title = boardTitle;
                changed = true;
            }
            if (changed) {
                found.updatedAt = Date.now();
                localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
            }
            return found.id;
        }
    }

    // 3. Создаем новую доску с названием канала в папке "Видео"
    const newBoardId = "board_" + Math.random().toString(36).substring(2, 11);
    const newBoardData = {
        id: newBoardId,
        title: boardTitle,
        channelId: channelId,
        folderId: videoFolderId,
        width: 2400,
        height: 1600,
        createdAt: Date.now(),
        updatedAt: Date.now()
    };

    if (currentUid && db) {
        try {
            await setDoc(doc(db, "users", currentUid, "whiteboards", newBoardId), newBoardData);
        } catch (e) {
            console.error("Ошибка сохранения новой доски канала в Firestore:", e);
        }
    }

    const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
    const existingIdx = localBoards.findIndex(b => b.id === newBoardId);
    if (existingIdx !== -1) {
        localBoards[existingIdx] = newBoardData;
    } else {
        localBoards.push(newBoardData);
    }
    localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));

    ch.whiteboardId = newBoardId;
    saveChannels();

    return newBoardId;
}

async function openChannelWhiteboardModal(channelId) {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return;

    const modal = document.getElementById('videoWhiteboardModal');
    const titleEl = document.getElementById('videoWhiteboardModalTitle');
    const openExtBtn = document.getElementById('videoWhiteboardOpenExternalBtn');
    const loader = document.getElementById('videoWhiteboardLoader');
    const iframe = document.getElementById('videoWhiteboardIframe');
    if (!modal || !iframe) return;

    titleEl.textContent = ch.name ? `Доска канала: ${ch.name}` : 'Доска канала';
    if (loader) loader.style.display = 'flex';
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    try {
        const boardId = await getOrCreateChannelWhiteboard(channelId);
        if (!boardId) {
            closeVideoWhiteboardModal();
            return;
        }

        if (openExtBtn) {
            openExtBtn.href = `whiteboard.html?id=${encodeURIComponent(boardId)}`;
        }

        iframe.onload = () => {
            if (loader) loader.style.display = 'none';
        };

        iframe.src = `whiteboard.html?id=${encodeURIComponent(boardId)}&embed=1`;
    } catch (err) {
        console.error("Ошибка при открытии доски канала:", err);
        if (loader) loader.style.display = 'none';
    }
}

function syncChannelWhiteboardTitle(channelId, newTitle) {
    if (!channelId || !newTitle) return;
    const ch = channels.find(c => c.id === channelId);
    if (!ch || !ch.whiteboardId) return;

    const boardId = ch.whiteboardId;
    if (currentUid && db) {
        updateDoc(doc(db, "users", currentUid, "whiteboards", boardId), {
            title: newTitle,
            updatedAt: Date.now()
        }).catch(() => { });
    }

    const localBoards = JSON.parse(localStorage.getItem('whiteboards_list') || '[]');
    const idx = localBoards.findIndex(b => b.id === boardId);
    if (idx !== -1) {
        localBoards[idx].title = newTitle;
        localBoards[idx].updatedAt = Date.now();
        localStorage.setItem('whiteboards_list', JSON.stringify(localBoards));
    }
}

function initVideoWhiteboardModalHandlers() {
    const closeBtn = document.getElementById('videoWhiteboardCloseBtn');
    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeVideoWhiteboardModal();
        });
    }

    const modal = document.getElementById('videoWhiteboardModal');
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target.id === 'videoWhiteboardModal') {
                closeVideoWhiteboardModal();
            }
        });
    }

    const fullscreenBtn = document.getElementById('videoWhiteboardFullscreenBtn');
    if (fullscreenBtn) {
        fullscreenBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = document.querySelector('.video-whiteboard-modal-card');
            if (!card) return;
            const isFull = card.classList.toggle('is-fullscreen');
            const iconExpand = fullscreenBtn.querySelector('.icon-expand');
            const iconCompress = fullscreenBtn.querySelector('.icon-compress');
            if (iconExpand && iconCompress) {
                iconExpand.style.display = isFull ? 'none' : 'block';
                iconCompress.style.display = isFull ? 'block' : 'none';
            }
            fullscreenBtn.title = isFull ? 'Восстановить размер' : 'Развернуть на весь экран';
        });
    }

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const m = document.getElementById('videoWhiteboardModal');
            if (m && m.style.display === 'flex') {
                closeVideoWhiteboardModal();
            }
        }
    });

    window.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'closeWhiteboardModal') {
            closeVideoWhiteboardModal();
        }
    });

    // Проброс вставки изображения (Ctrl+V / Cmd+V) в открытое модальное окно доски
    window.addEventListener('paste', (e) => {
        const m = document.getElementById('videoWhiteboardModal');
        if (!m || m.style.display !== 'flex') return;

        const clipboardData = e.clipboardData || window.clipboardData;
        if (!clipboardData) return;

        let imageFile = null;
        if (clipboardData.items) {
            for (let i = 0; i < clipboardData.items.length; i++) {
                const item = clipboardData.items[i];
                if (item.type && item.type.startsWith('image/')) {
                    imageFile = item.getAsFile();
                    break;
                }
            }
        }
        if (!imageFile && clipboardData.files && clipboardData.files.length > 0) {
            for (let i = 0; i < clipboardData.files.length; i++) {
                const file = clipboardData.files[i];
                if (file.type && file.type.startsWith('image/')) {
                    imageFile = file;
                    break;
                }
            }
        }

        if (imageFile) {
            e.preventDefault();
            e.stopPropagation();
            const reader = new FileReader();
            reader.onload = (ev) => {
                const iframe = document.getElementById('videoWhiteboardIframe');
                if (iframe && iframe.contentWindow) {
                    iframe.contentWindow.postMessage({ type: 'pasteImage', dataUrl: ev.target.result }, '*');
                }
            };
            reader.readAsDataURL(imageFile);
        }
    });
}

initVideoWhiteboardModalHandlers();
setTimeout(() => {
    syncAllVideoBoardsToVideoFolder();
}, 400);




