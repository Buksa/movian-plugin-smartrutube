'use strict';

var account = require('./account');
var prop = require('movian/prop');
var pending;

module.exports = function(page) {
    var timer;
    var meta = page.metadata;
    page.type = 'raw';
    meta.title = 'Аккаунт RUTUBE';
    meta.glwview = Plugin.path + 'views/account.view';

    function active() { return pending === cancel && !prop.isZombie(page.root); }
    function cancel() {
        if (pending === cancel) pending = null;
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
        if (prop.isZombie(page.root)) return;
        meta.code = null;
        meta.qr = null;
        meta.waiting = 0;
        meta.status = 'Вход отменён';
    }
    function show(message) {
        meta.user = account.name() || '';
        meta.status = message || 'Вы вошли в RUTUBE';
        page.loading = false;
    }
    function begin() {
        if (account.name() || active()) return;
        if (pending) pending();
        pending = cancel;
        meta.waiting = 1;
        meta.status = 'Запрашиваем код…';
        var challenge, deadline, delay;
        function fail(e) {
            if (!active()) return;
            cancel();
            show(e.message);
        }
        function valid() { return active() && Date.now() < deadline; }
        function tick() {
            if (!active()) return;
            try {
                if (!valid()) throw new Error('Код истёк. Запросите новый.');
                if (account.poll(challenge.device_code, valid)) {
                    cancel();
                    show();
                } else if (active()) timer = setTimeout(tick, delay);
            } catch (e) { fail(e); }
        }
        try {
            challenge = account.start();
            if (!active()) return;
            deadline = Date.now() + challenge.expires_in * 1000;
            delay = Math.max(5, Number(challenge.interval) || 10) * 1000;
            meta.code = challenge.user_code;
            meta.status = 'Сканируйте QR-код или введите код на сайте';
            var qr = require('./vendor/qrcode')(0, 'M');
            qr.addData('https://rutube.ru/activate/?user_code=' + encodeURIComponent(challenge.user_code));
            qr.make();
            meta.qr = qr.createDataURL(6);
            page.loading = false;
            timer = setTimeout(tick, delay);
        } catch (e) { fail(e); }
    }
    if (pending) pending();
    page.onEvent('Login', begin);
    page.onEvent('CancelLogin', function() { if (active()) cancel(); });
    page.onEvent('Logout', function() {
        cancel();
        account.logout();
        show('Вы вышли из аккаунта на этом устройстве');
    });
    if (account.name()) {
        account.verify(function(err) {
            if (!prop.isZombie(page.root)) show(err && err.message);
        });
    } else begin();
};
