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
var CONTENT_TIMEOUT = 15000;
var generation = 0;
var checking;
var sessionListeners = [];
exports.generation = function() { return generation; };
exports.onSessionChange = function(listener) { sessionListeners.push(listener); };

function request(path, body, token, callback) {
    var headers = {Accept: 'application/json', Referer: origin + '/'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (typeof body === 'string') headers['Content-Type'] = 'application/json';
    var options = {headers: headers, verifySSL: true, noFollow: true, noFail: true,
        noAuth: true, caching: false};
    if (body) {
        options.method = 'POST';
        options.postdata = body;
    }
    if (callback) {
        // Movian HTTP has no cancellation handle. Retire the callback before
        // releasing waiters so a late 401 cannot trigger token rotation.
        var timer = setTimeout(function() {
            var report = callback;
            callback = null;
            var timeout = new Error('RUTUBE не ответил за 15 секунд. Обновите страницу.');
            timeout.timedOut = true;
            report(timeout);
        }, CONTENT_TIMEOUT);
        var receive = function(err, response) {
            if (!callback) return;
            clearTimeout(timer);
            var report = callback;
            callback = null;
            if (err) return report(err);
            var reply;
            try { reply = decode(response); }
            catch (e) { return report(e); }
            report(null, reply);
        };
        try { http.request(origin + path, options, receive); }
        catch (e) {
            if (!callback) throw e;
            receive(e);
        }
        return;
    }
    var response;
    try { response = http.request(origin + path, options); }
    catch (e) { throw new Error('Нет соединения с RUTUBE: ' + e.message); }
    return decode(response);
}

function decode(response) {
    var data;
    try { data = JSON.parse(response.toString()); }
    catch (e) {
        if (response.statuscode === 200) throw new Error('Некорректный ответ RUTUBE');
    }
    return {status: response.statuscode, data: data || {}};
}

function success(reply) {
    // RUTUBE answers a token refresh with 201.
    if (reply.status !== 200 && reply.status !== 201) throw new Error('RUTUBE: HTTP ' + reply.status);
    return reply.data;
}

function save(value, rotation) {
    // Persist rotated refresh tokens and logout before the store's delayed flush.
    store.session = value;
    session = value;
    if (!rotation) {
        generation++;
        checking = null;
        checked = !!value;
        sessionListeners.forEach(function(listener) { listener(); });
    }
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
    var reply = request('/multipass/api/v3/accounts/token/', JSON.stringify({refreshToken: current.refresh}));
    if (current !== session) throw new Error('Аккаунт изменился');
    if (reply.status === 400 || reply.status === 401) expired();
    var value = tokens(success(reply));
    value.id = current.id;
    value.name = current.name;
    save(value, true);
}

function verify() {
    var current = session;
    var reply = request(profilePath, null, current.access);
    if (current !== session) throw new Error('Аккаунт изменился');
    if (reply.status === 401) {
        refresh(current);
        current = session;
        reply = request(profilePath, null, current.access);
        if (current !== session) throw new Error('Аккаунт изменился');
        if (reply.status === 401) expired();
    }
    var profile = success(reply);
    try { identify(session, profile); } catch (e) { expired(); }
    checked = true;
}

function due() {
    return session.expires && Date.now() >= session.expires - 30000;
}

// M7 releases the JS context during synchronous HTTP. Join callers arriving
// during verification/rotation, but never attach a new login to an old queue.
function prepare(rejected, checkProfile, done) {
    if (!session) return done();
    if (checking) {
        checking.push(function(err) {
            if (err) return done(err);
            if (rejected === session || (checkProfile && !checked)) return prepare(rejected, checkProfile, done);
            done();
        });
        return;
    }
    if (rejected !== session && !checkProfile && checked && !due()) return done();
    var queue = checking = [done];
    var failure;
    try {
        if (rejected === session || due()) refresh(session);
        if (checkProfile || !checked) verify();
    } catch (e) { failure = e; }
    if (checking === queue) checking = null;
    queue.forEach(function(resume) { resume(failure); });
}

exports.get = function(path, done, speculative) {
    var owner = generation;
    function send(retry, error) {
        if (error) return done(error);
        if (owner !== generation) return done(new Error('Аккаунт изменился'));
        var current = session;
        request(path, null, current && current.access, function(err, reply) {
            if (owner !== generation) return done(new Error('Аккаунт изменился'));
            if (err) return done(err);
            if (reply.status === 401 && current && !speculative && !retry) {
                return prepare(current, false, function(e) { send(true, e); });
            }
            var data;
            try {
                if (reply.status === 401 && retry && current === session) expired();
                data = success(reply);
            } catch (e) { return done(e); }
            done(null, data);
        });
    }
    if (speculative) {
        if (session && (checking || !checked || due())) return done(new Error('Требуется проверка сессии'));
        return send(false);
    }
    prepare(null, false, function(err) { send(false, err); });
};

exports.name = function() { return session && session.name; };
exports.verify = function(done) { prepare(null, true, done); };
exports.logout = function() { save(null); };
