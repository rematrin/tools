const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const fetch = require("node-fetch");
const { google } = require("googleapis");

admin.initializeApp();

const GOOGLE_SCOPES = [
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/youtube",
    "https://www.googleapis.com/auth/youtube.force-ssl"
];

function getOAuth2Client() {
    const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "595986762798-1pm4iaiom54d4bflvnp1hrf4iugqfvhu.apps.googleusercontent.com";
    const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || process.env.GOOGLE_REDIRECT_URI || "https://us-central1-tools-c98fd.cloudfunctions.net/googleCalendarCallback";
    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

// Универсальная функция обновления Google токена (Calendar + YouTube)
async function performTokenRefresh(uid) {
    const db = admin.firestore();
    const userDocRef = db.collection("users").doc(uid);
    const userDoc = await userDocRef.get();

    if (!userDoc.exists) {
        throw new HttpsError("not-found", "Документ пользователя не найден в базе данных.");
    }

    const userData = userDoc.data();
    const refreshToken = userData.google_refresh_token || userData.google_calendar_refresh_token || userData.google_youtube_refresh_token;

    if (!refreshToken) {
        throw new HttpsError(
            "failed-precondition",
            "Не найден Refresh Token для Google аккаунта. Пожалуйста, подключите аккаунт заново."
        );
    }

    const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "595986762798-1pm4iaiom54d4bflvnp1hrf4iugqfvhu.apps.googleusercontent.com";
    const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;

    if (!clientSecret) {
        throw new HttpsError(
            "internal",
            "На сервере не настроен GOOGLE_CALENDAR_CLIENT_SECRET. Пожалуйста, добавьте его в переменные окружения Firebase."
        );
    }

    console.log(`Обновление Google токена (YouTube + Calendar) для пользователя ${uid}...`);

    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token"
        }).toString()
    });

    const tokenData = await response.json();

    if (!response.ok) {
        console.error("Ошибка обмена токена Google API:", tokenData);
        if (tokenData.error === "invalid_grant") {
            await userDocRef.update({
                google_access_token: admin.firestore.FieldValue.delete(),
                google_refresh_token: admin.firestore.FieldValue.delete(),
                google_token_expiry: admin.firestore.FieldValue.delete(),
                google_calendar_access_token: admin.firestore.FieldValue.delete(),
                google_calendar_refresh_token: admin.firestore.FieldValue.delete(),
                google_calendar_token_expiry: admin.firestore.FieldValue.delete(),
                google_youtube_access_token: admin.firestore.FieldValue.delete(),
                google_youtube_refresh_token: admin.firestore.FieldValue.delete(),
                google_youtube_token_expiry: admin.firestore.FieldValue.delete()
            });
        }
        throw new HttpsError(
            "permission-denied",
            `Google API Error: ${tokenData.error_description || tokenData.error || "Неизвестная ошибка"}`
        );
    }

    const accessToken = tokenData.access_token;
    const expiresIn = tokenData.expires_in || 3600;
    const expiryTime = Date.now() + expiresIn * 1000;

    await userDocRef.update({
        google_access_token: accessToken,
        google_token_expiry: expiryTime,
        google_calendar_access_token: accessToken,
        google_calendar_token_expiry: expiryTime,
        google_youtube_access_token: accessToken,
        google_youtube_token_expiry: expiryTime,
        updated_at: admin.firestore.FieldValue.serverTimestamp()
    });

    console.log(`Google токен успешно обновлен для пользователя ${uid}`);

    return {
        access_token: accessToken,
        token_expiry: expiryTime
    };
}

exports.refreshCalendarToken = onCall({ cors: true }, async (request) => {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Запрос должен быть отправлен от авторизованного пользователя.");
    }
    return performTokenRefresh(request.auth.uid);
});

exports.refreshYouTubeToken = onCall({ cors: true }, async (request) => {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Запрос должен быть отправлен от авторизованного пользователя.");
    }
    return performTokenRefresh(request.auth.uid);
});

exports.refreshGoogleToken = onCall({ cors: true }, async (request) => {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Запрос должен быть отправлен от авторизованного пользователя.");
    }
    return performTokenRefresh(request.auth.uid);
});

// Генерируем URL для авторизации Google API с офлайн-доступом
exports.getCalendarAuthUrl = onCall({ cors: true }, async (request) => {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Запрос должен быть отправлен от авторизованного пользователя.");
    }
    const uid = request.auth.uid;
    const returnUrl = request.data?.returnUrl || null;
    const statePayload = returnUrl ? JSON.stringify({ uid, returnUrl }) : uid;
    
    const oauth2Client = getOAuth2Client();
    const url = oauth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: GOOGLE_SCOPES,
        state: statePayload
    });
    return { url };
});

exports.getYouTubeAuthUrl = onCall({ cors: true }, async (request) => {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Запрос должен быть отправлен от авторизованного пользователя.");
    }
    const uid = request.auth.uid;
    const returnUrl = request.data?.returnUrl || null;
    const statePayload = returnUrl ? JSON.stringify({ uid, returnUrl }) : uid;

    const oauth2Client = getOAuth2Client();
    const url = oauth2Client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        scope: GOOGLE_SCOPES,
        state: statePayload
    });
    return { url };
});

// Коллбэк-эндпоинт, который Google вызывает после успешного входа
exports.googleCalendarCallback = onRequest({ cors: true }, async (req, res) => {
    const code = req.query.code;
    const rawState = req.query.state;

    if (!code || !rawState) {
        return res.status(400).send("Не передан код авторизации или ID пользователя.");
    }

    let uid = rawState;
    let redirectUrl = process.env.FRONTEND_URL || "https://rematrin.github.io/tools/todo.html";

    try {
        const parsed = JSON.parse(rawState);
        if (parsed.uid) uid = parsed.uid;
        if (parsed.returnUrl) redirectUrl = parsed.returnUrl;
    } catch (e) {
        // rawState был простым uid
    }

    try {
        const oauth2Client = getOAuth2Client();
        const { tokens } = await oauth2Client.getToken(code);

        const db = admin.firestore();
        const expiryTime = tokens.expiry_date || (Date.now() + (tokens.expires_in || 3600) * 1000);
        const updateData = {
            google_access_token: tokens.access_token,
            google_token_expiry: expiryTime,
            google_calendar_access_token: tokens.access_token,
            google_calendar_token_expiry: expiryTime,
            google_youtube_access_token: tokens.access_token,
            google_youtube_token_expiry: expiryTime,
            updated_at: admin.firestore.FieldValue.serverTimestamp()
        };

        if (tokens.refresh_token) {
            updateData.google_refresh_token = tokens.refresh_token;
            updateData.google_calendar_refresh_token = tokens.refresh_token;
            updateData.google_youtube_refresh_token = tokens.refresh_token;
        }

        await db.collection("users").doc(uid).set(updateData, { merge: true });

        // Перенаправляем пользователя обратно на фронтенд
        res.redirect(redirectUrl);
    } catch (error) {
        console.error("Ошибка в googleCalendarCallback:", error);
        res.status(500).send("Ошибка авторизации Google: " + error.message);
    }
});

// Универсальный CORS-прокси для Notion API
exports.notionProxy = onRequest({ cors: true }, async (req, res) => {
    // Обработка предварительного запроса CORS (OPTIONS)
    if (req.method === "OPTIONS") {
        res.set("Access-Control-Allow-Origin", "*");
        res.set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
        res.set("Access-Control-Allow-Headers", "Content-Type, Authorization, Notion-Version");
        return res.status(204).send("");
    }

    res.set("Access-Control-Allow-Origin", "*");

    try {
        const { endpoint, method = "POST", body, token } = req.body || {};

        if (!token) {
            return res.status(400).json({ error: "Не передан Notion API токен (token)" });
        }
        if (!endpoint) {
            return res.status(400).json({ error: "Не указан endpoint Notion API" });
        }

        const cleanEndpoint = endpoint.replace(/^\//, "");
        const notionUrl = `https://api.notion.com/v1/${cleanEndpoint}`;

        const fetchHeaders = {
            "Authorization": `Bearer ${token.trim()}`,
            "Notion-Version": "2022-06-28",
            "Content-Type": "application/json"
        };

        const fetchOptions = {
            method: method.toUpperCase(),
            headers: fetchHeaders
        };

        const hasBodyMethod = ["POST", "PATCH", "PUT"].includes(fetchOptions.method);
        if (hasBodyMethod && body !== undefined && body !== null) {
            fetchOptions.body = typeof body === "string" ? body : JSON.stringify(body);
        }

        const notionResponse = await fetch(notionUrl, fetchOptions);
        const text = await notionResponse.text();

        let data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            data = { raw: text };
        }

        return res.status(notionResponse.status).json(data);
    } catch (err) {
        console.error("Ошибка в notionProxy:", err);
        return res.status(500).json({
            error: "Внутренняя ошибка прокси Notion: " + err.message
        });
    }
});

// CORS-прокси для HTML-выгрузки Google Таблиц (сохраняет гиперссылки в ячейках)
exports.sheetHtmlProxy = onRequest({ cors: true }, async (req, res) => {
    if (req.method === "OPTIONS") {
        res.set("Access-Control-Allow-Origin", "*");
        res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
        res.set("Access-Control-Allow-Headers", "Content-Type");
        return res.status(204).send("");
    }

    res.set("Access-Control-Allow-Origin", "*");

    try {
        const id = String(req.query.id || "").trim();
        const gid = String(req.query.gid || "0").trim();

        if (!/^[a-zA-Z0-9-_]{10,120}$/.test(id)) {
            return res.status(400).json({ error: "Некорректный ID таблицы" });
        }
        if (!/^\d+$/.test(gid)) {
            return res.status(400).json({ error: "Некорректный gid листа" });
        }

        let sheetUrl = `https://docs.google.com/spreadsheets/d/${id}/htmlview/sheet?gid=${gid}`;
        let response = await fetch(sheetUrl, {
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; RetoolsSheetProxy/1.0)"
            }
        });
        let html = await response.text();
        if (!response.ok || !html.includes("<table")) {
            sheetUrl = `https://docs.google.com/spreadsheets/d/${id}/htmlview?gid=${gid}&single=true`;
            response = await fetch(sheetUrl, {
                headers: {
                    "User-Agent": "Mozilla/5.0 (compatible; RetoolsSheetProxy/1.0)"
                }
            });
            html = await response.text();
        }
        res.set("Content-Type", "text/html; charset=utf-8");
        return res.status(response.status).send(html);
    } catch (err) {
        console.error("Ошибка в sheetHtmlProxy:", err);
        return res.status(500).json({
            error: "Внутренняя ошибка прокси Google Таблиц: " + err.message
        });
    }
});


