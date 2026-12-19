// M7's store proxy requires non-strict assignments.
var http = require('movian/http');
var fs = require('fs');
var store = require('movian/store').create('account');
var session = store.session;
var origin = 'https://rutube.ru';
var device = '/multipass/api/v3/oauth2/device/';
var clientId = 'ul5SQtaqlUVbWe1OSVIt124jNkzOok4It4nvXzFk'; // Public device client ID
var profilePath = '/api/profile/user?picture_type=ios';
var checked = false;
var refreshing = false;

function request(path, body, token) {
    var headers = {Accept: 'application/json', Referer: origin + '/'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (typeof body === 'string') headers['Content-Type'] = 'application/json';
    var options = {headers: headers, verifySSL: true, noFollow: true, noFail: true,
        noAuth: true, caching: false};
    if (body) {
        options.method = 'POST';
        options.postdata = body;
    }
    var response;
    try { response = http.request(origin + path, options); }
    catch (e) { throw new Error('Нет соединения с RUTUBE: ' + e.message); }
    var data;
    try { data = JSON.parse(response.toString()); }
    catch (e) {
        if (response.statuscode === 200) throw new Error('Некорректный ответ RUTUBE');
    }
    return {status: response.statuscode, data: data || {}};
}

function success(reply) {
    if (reply.status !== 200) throw new Error('RUTUBE: HTTP ' + reply.status);
    return reply.data;
}

function save(value) {
    // Persist rotated refresh tokens and logout before the store's delayed flush.
    store.session = value;
    session = value;
    checked = !!value;
    fs.writeFileSync(Core.storagePath + '/store/account', JSON.stringify({session: value}));
}

function tokens(data) {
    if (!data.access_token || !data.refresh_token) throw new Error('RUTUBE не вернул полную сессию');
    return {access: data.access_token, refresh: data.refresh_token,
        expires: data.expires_in > 0 ? Date.now() + data.expires_in * 1000 : 0};
}

function identify(value, profile) {
    if (!(profile.id > 0) || (value.id && value.id !== String(profile.id))) {
        throw new Error('RUTUBE не подтвердил профиль');
    }
    value.id = String(profile.id);
    value.name = profile.name || 'RUTUBE ' + value.id;
}

exports.start = function() {
    var code = success(request(device + 'code', {client_id: clientId}));
    if (!code.device_code || !code.user_code || !(code.expires_in > 0)) throw new Error('Не удалось получить код');
    return code;
};

exports.poll = function(code, active) {
    var reply = request(device + 'token', {grant_type: 'device_code', client_id: clientId, device_code: code});
    if (reply.status === 400 && String(reply.data.code) === '1004003') return false;
    var value = tokens(success(reply));
    if (!active()) return false;
    identify(value, success(request(profilePath, null, value.access)));
    if (!active()) return false;
    save(value);
    return true;
};

function expired() {
    save(null);
    throw new Error('Сессия завершена. Войдите снова в разделе «Аккаунт».');
}

function refresh(current) {
    if (refreshing) throw new Error('Сессия обновляется. Повторите запрос.');
    refreshing = true;
    try {
        var reply = request('/multipass/api/v3/accounts/token/', JSON.stringify({refreshToken: current.refresh}));
        if (current !== session) throw new Error('Аккаунт изменился');
        if (reply.status === 400 || reply.status === 401) expired();
        var value = tokens(success(reply));
        value.id = current.id;
        value.name = current.name;
        var wasChecked = checked;
        save(value);
        checked = wasChecked;
    } finally { refreshing = false; }
}

function authorized(path) {
    var current = session;
    var reply = request(path, null, current.access);
    if (current !== session) throw new Error('Аккаунт изменился');
    if (reply.status === 401) {
        refresh(current);
        current = session;
        reply = request(path, null, current.access);
        if (current !== session) throw new Error('Аккаунт изменился');
        if (reply.status === 401) expired();
    }
    return success(reply);
}

exports.get = function(path) {
    if (!session) return success(request(path));
    if (session.expires && Date.now() >= session.expires - 30000) refresh(session);
    if (!checked || path === profilePath) {
        var profile = authorized(profilePath);
        try { identify(session, profile); } catch (e) { expired(); }
        checked = true;
        if (path === profilePath) return profile;
    }
    return authorized(path);
};

exports.name = function() { return session && session.name; };
exports.verify = function() { if (session) exports.get(profilePath); };
exports.logout = function() { save(null); };
