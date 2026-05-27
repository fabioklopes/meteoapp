/* ============================================================
   MeteoApp - Monitor Meteorológico
   Fonte de dados: Open-Meteo (https://open-meteo.com) - API pública gratuita
   ============================================================ */

const App = (() => {
    const state = {
        lat: null,
        lon: null,
        data: null,
        charts: {},
        location: { label: '', lat: null, lon: null },
        suggestionsActive: -1,
        searchAbort: null,
        searchTimer: null
    };

    const OPEN_METEO_URL  = 'https://api.open-meteo.com/v1/forecast';
    const GEO_URL         = 'https://geocoding-api.open-meteo.com/v1/reverse';
    const GEO_SEARCH_URL  = 'https://geocoding-api.open-meteo.com/v1/search';
    const NOMINATIM_URL   = 'https://nominatim.openstreetmap.org/search';
    const NOMINATIM_REV   = 'https://nominatim.openstreetmap.org/reverse';
    const VIACEP_URL      = 'https://viacep.com.br/ws';
    const WTTR_URL        = 'https://wttr.in';

    const CONTACT = {
        email: 'fabioklopes@outlook.com.br',
        phoneIntl: '5511933559562',
        phoneDisplay: '(11) 9-3355-9562'
    };

    /* ---------- Utilitários ---------- */

    const $ = (sel) => document.querySelector(sel);

    function showToast(msg, variant = 'dark') {
        const toastEl = $('#appToast');
        toastEl.className = `toast align-items-center text-bg-${variant} border-0`;
        $('#toastBody').textContent = msg;
        bootstrap.Toast.getOrCreateInstance(toastEl, { delay: 3500 }).show();
    }

    function showLoading(text = 'Carregando...') {
        let el = document.querySelector('.loading-overlay');
        if (!el) {
            el = document.createElement('div');
            el.className = 'loading-overlay';
            el.innerHTML = `<div class="spinner-border text-light" style="width:3rem;height:3rem"></div><div id="loadingText"></div>`;
            document.body.appendChild(el);
        }
        el.querySelector('#loadingText').textContent = text;
        el.style.display = 'flex';
    }

    function hideLoading() {
        const el = document.querySelector('.loading-overlay');
        if (el) el.style.display = 'none';
    }

    function degToCardinal(deg) {
        if (deg == null || isNaN(deg)) return '--';
        const dirs = ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE',
                      'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
        return dirs[Math.round(deg / 22.5) % 16];
    }

    function beaufort(speedKmh) {
        const scale = [
            [1, 'Calmaria'], [5, 'Aragem'], [11, 'Brisa leve'], [19, 'Brisa fraca'],
            [28, 'Brisa moderada'], [38, 'Brisa forte'], [49, 'Vento fresco'],
            [61, 'Vento forte'], [74, 'Vento muito forte'], [88, 'Ventania'],
            [102, 'Vendaval'], [117, 'Tempestade']
        ];
        for (const [limit, name] of scale) if (speedKmh < limit) return name;
        return 'Furacão';
    }

    function cloudDescription(pct) {
        if (pct < 10) return 'Céu limpo';
        if (pct < 30) return 'Pouco nublado';
        if (pct < 60) return 'Parcialmente nublado';
        if (pct < 85) return 'Nublado';
        return 'Encoberto';
    }

    function dewComfort(dew, _temp) {
        if (dew < 10) return 'Ar muito seco';
        if (dew < 13) return 'Seco e agradável';
        if (dew < 16) return 'Confortável';
        if (dew < 18) return 'Confortável (limite)';
        if (dew < 21) return 'Levemente úmido';
        if (dew < 24) return 'Desconfortável';
        return 'Opressivo';
    }

    function visibilityDescription(km) {
        if (km >= 20) return 'Excelente';
        if (km >= 10) return 'Boa';
        if (km >= 5)  return 'Moderada';
        if (km >= 1)  return 'Reduzida';
        return 'Muito baixa';
    }

    /* ============================================================
       Avaliação das condições de vôo (pensando como piloto)
       Critérios baseados em VFR/MVFR/IFR/LIFR.
       Prudente: qualquer fator crítico eleva o alerta.
       Cores: primary (perfeito) → success → warning → danger
       ============================================================ */
    function assessFlightConditions(c, visKm) {
        const wind   = c.wind_speed_10m;
        const gusts  = c.wind_gusts_10m ?? wind;
        const clouds = c.cloud_cover;
        const temp   = c.temperature_2m;
        const dew    = c.dew_point_2m;
        const spread = temp - dew;

        const warnings = [];
        let level = 'primary'; // começa com cenário ideal
        const bump = (newLevel) => {
            const order = ['primary', 'success', 'warning', 'danger'];
            if (order.indexOf(newLevel) > order.indexOf(level)) level = newLevel;
        };

        // ---------- Visibilidade ----------
        if (visKm < 3)        { bump('danger');  warnings.push(`Visibilidade IFR/LIFR (${visKm.toFixed(1)} km)`); }
        else if (visKm < 5)   { bump('warning'); warnings.push(`Visibilidade marginal (${visKm.toFixed(1)} km)`); }
        else if (visKm < 8)   { bump('success'); warnings.push(`Visibilidade reduzida (${visKm.toFixed(1)} km)`); }

        // ---------- Vento e rajadas ----------
        if (wind >= 40 || gusts >= 50)      { bump('danger');  warnings.push(`Vento perigoso (${wind.toFixed(0)} km/h, raj. ${gusts.toFixed(0)} km/h)`); }
        else if (wind >= 28 || gusts >= 38) { bump('warning'); warnings.push(`Vento forte (${wind.toFixed(0)} km/h)`); }
        else if (wind >= 19 || gusts >= 28) { bump('success'); warnings.push(`Brisa moderada (${wind.toFixed(0)} km/h)`); }

        if (gusts - wind >= 15)             { bump('warning'); warnings.push(`Rajadas instáveis (Δ ${(gusts-wind).toFixed(0)} km/h)`); }

        // ---------- Cobertura de nuvens ----------
        if (clouds >= 85)      { bump('warning'); warnings.push(`Céu encoberto (${clouds}%) — possível teto baixo`); }
        else if (clouds >= 60) { bump('success'); warnings.push(`Nublado (${clouds}%)`); }
        else if (clouds >= 30) { bump('success'); warnings.push(`Parcialmente nublado (${clouds}%)`); }

        // ---------- Spread Temperatura-Orvalho (risco de neblina) ----------
        if (spread < 2)       { bump('danger');  warnings.push(`Risco crítico de neblina (T-Td ${spread.toFixed(1)} °C)`); }
        else if (spread < 3)  { bump('warning'); warnings.push(`Risco de neblina (T-Td ${spread.toFixed(1)} °C)`); }
        else if (spread < 5)  { bump('success'); warnings.push(`Atenção à umidade (T-Td ${spread.toFixed(1)} °C)`); }

        // ---------- Combo crítico: teto baixo + visibilidade ruim ----------
        if (clouds >= 85 && visKm < 5) {
            bump('danger');
            warnings.push('Teto baixo combinado com baixa visibilidade');
        }

        const profiles = {
            primary: {
                title: 'Condições ideais para vôo (VFR)',
                subtitle: 'Cenário perfeito — visibilidade ampla, vento calmo e céu favorável.',
                badge: 'VFR'
            },
            success: {
                title: 'Vôo viável com atenção (VFR)',
                subtitle: 'Condições favoráveis, porém com fatores que pedem monitoramento.',
                badge: 'VFR+'
            },
            warning: {
                title: 'Vôo marginal — proceda com cautela (MVFR)',
                subtitle: 'Pilotos VFR menos experientes devem reconsiderar. Avalie alternativas.',
                badge: 'MVFR'
            },
            danger: {
                title: 'Vôo NÃO recomendado (IFR/LIFR)',
                subtitle: 'Condições adversas. Apenas pilotos IFR habilitados e aeronaves equipadas.',
                badge: 'IFR'
            }
        };

        return { level, ...profiles[level], warnings };
    }

    function renderFlightBanner(assessment) {
        const banner = $('#flightBanner');
        banner.style.display = '';
        banner.className = `flight-banner level-${assessment.level}`;
        $('#flightBannerTitle').textContent = assessment.title;
        $('#flightBannerSubtitle').textContent = assessment.subtitle;
        $('#flightBannerBadge').textContent = assessment.badge;
        const list = $('#flightBannerList');
        list.innerHTML = assessment.warnings
            .slice(0, 4)
            .map(w => `<li>${w}</li>`)
            .join('');
    }

    /* ============================================================
       Detecção e parser do campo de localização
       ============================================================ */
    const COORD_RE = /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/;

    function isCoordinates(value) {
        const m = value.match(COORD_RE);
        if (!m) return null;
        const lat = parseFloat(m[1].replace(',', '.'));
        const lon = parseFloat(m[2].replace(',', '.'));
        if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
        return { lat, lon };
    }

    function isCEP(value) {
        // Aceita apenas dígitos (sem hífen/espaço) com exatamente 8 caracteres
        const clean = value.replace(/\D/g, '');
        if (clean.length !== 8) return null;
        // Se a entrada original tinha letras ou separadores não puramente numéricos misturados, rejeita
        if (!/^\d{8}$/.test(value.trim())) return null;
        return clean;
    }

    /* ---------- Geocodificação ---------- */

    async function reverseGeocode() {
        try {
            const url = `${GEO_URL}?latitude=${state.lat}&longitude=${state.lon}&language=pt&count=1`;
            const r = await fetch(url);
            if (!r.ok) return;
            const j = await r.json();
            if (j.results && j.results[0]) {
                const r0 = j.results[0];
                const parts = [r0.name, r0.admin1, r0.country].filter(Boolean);
                const label = `${parts.join(', ')} (${state.lat.toFixed(3)}, ${state.lon.toFixed(3)})`;
                $('#locationDisplay').value = label;
                state.location = { label, lat: state.lat, lon: state.lon };
            }
        } catch (_) { /* silencioso */ }
    }

    /* Compõe rótulo amigável a partir do retorno do Nominatim */
    function nominatimLabel(item) {
        const a = item.address || {};
        const street = a.road || a.pedestrian || a.cycleway || a.footway || '';
        const neigh  = a.suburb || a.neighbourhood || a.quarter || a.hamlet || '';
        const city   = a.city || a.town || a.village || a.municipality || a.county || '';
        const state  = a.state_code || a.state || '';
        const main   = [street, neigh].filter(Boolean).join(' - ') || item.name || item.display_name.split(',')[0];
        const tail   = [city, state].filter(Boolean).join(' / ');
        return { label: main + (tail ? ` • ${tail}` : ''), detail: item.display_name };
    }

    async function searchPlaces(query) {
        if (state.searchAbort) state.searchAbort.abort();
        state.searchAbort = new AbortController();

        // 1ª tentativa — Nominatim (OSM): suporta CEPs, bairros, ruas e municípios
        try {
            const url = `${NOMINATIM_URL}?q=${encodeURIComponent(query)}&format=json&addressdetails=1&limit=8&accept-language=pt-BR&countrycodes=br`;
            const r = await fetch(url, {
                signal: state.searchAbort.signal,
                headers: { 'Accept': 'application/json' }
            });
            if (r.ok) {
                const arr = await r.json();
                if (Array.isArray(arr) && arr.length > 0) {
                    return arr.map(it => {
                        const { label, detail } = nominatimLabel(it);
                        return {
                            label,
                            detail,
                            lat: parseFloat(it.lat),
                            lon: parseFloat(it.lon)
                        };
                    });
                }
            }
        } catch (e) {
            if (e.name === 'AbortError') return null;
            console.warn('[MeteoApp] Nominatim falhou, usando Open-Meteo:', e.message);
        }

        // Fallback — Open-Meteo (apenas municípios)
        try {
            const url = `${GEO_SEARCH_URL}?name=${encodeURIComponent(query)}&language=pt&count=8`;
            const r = await fetch(url, { signal: state.searchAbort.signal });
            if (!r.ok) return [];
            const j = await r.json();
            return (j.results || []).map(it => ({
                label: [it.name, it.admin1, it.country_code].filter(Boolean).join(', '),
                detail: it.admin2 || it.admin3 || '',
                lat: it.latitude,
                lon: it.longitude
            }));
        } catch (e) {
            if (e.name === 'AbortError') return null;
            return [];
        }
    }

    async function lookupCEP(cep) {
        showLoading(`Consultando CEP ${cep}...`);
        try {
            const r = await fetch(`${VIACEP_URL}/${cep}/json/`);
            const j = await r.json();
            if (j.erro) {
                showToast('CEP não encontrado.', 'warning');
                return null;
            }
            // ViaCEP não retorna lat/lon — geocodifica com a rua/bairro/cidade obtidos
            const fullAddress = [j.logradouro, j.bairro, j.localidade, j.uf, 'Brasil']
                .filter(Boolean).join(', ');
            const cepFormatted = cep.replace(/^(\d{5})(\d{3})$/, '$1-$2');

            // Tenta Nominatim com o endereço completo; cai para Município/UF se não houver rua
            let results = await searchPlaces(fullAddress);
            if ((!results || !results.length) && (j.localidade || j.uf)) {
                results = await searchPlaces([j.localidade, j.uf].filter(Boolean).join(', '));
            }
            if (!results || !results.length) {
                showToast('Não foi possível geocodificar o CEP.', 'warning');
                return null;
            }
            const first = results[0];
            const label = `${[j.logradouro, j.bairro, j.localidade, j.uf].filter(Boolean).join(', ')} • CEP ${cepFormatted}`;
            return { label, lat: first.lat, lon: first.lon };
        } catch (e) {
            console.error(e);
            showToast('Erro ao consultar CEP.', 'danger');
            return null;
        } finally {
            hideLoading();
        }
    }

    /* ---------- Dropdown de sugestões ---------- */

    function renderSuggestions(items) {
        const box = $('#locationSuggestions');
        if (!items || items.length === 0) {
            box.hidden = true;
            box.innerHTML = '';
            return;
        }
        box.innerHTML = items.map((it, i) => `
            <div class="suggestion-item" data-idx="${i}">
                <i class="bi bi-geo-alt"></i>
                <div>
                    <div>${it.label}</div>
                    ${it.detail ? `<div class="small text-muted">${it.detail}</div>` : ''}
                </div>
            </div>
        `).join('');
        box.hidden = false;
        state.suggestionsActive = -1;
        // Anexa handler
        box.querySelectorAll('.suggestion-item').forEach((el, i) => {
            el.addEventListener('mousedown', (e) => {
                e.preventDefault();
                selectSuggestion(items[i]);
            });
        });
        // Guarda referência para teclado
        box._items = items;
    }

    function hideSuggestions() {
        const box = $('#locationSuggestions');
        box.hidden = true;
        box.innerHTML = '';
        box._items = null;
    }

    async function selectSuggestion(item) {
        $('#locationDisplay').value = item.label;
        state.location = { label: item.label, lat: item.lat, lon: item.lon };
        state.lat = item.lat;
        state.lon = item.lon;
        $('#btnRefresh').disabled = false;
        hideSuggestions();
        await fetchWeather();
    }

    /* ---------- Geolocalização (GPS) ---------- */

    function captureGPS() {
        if (!('geolocation' in navigator)) {
            showToast('Geolocalização não suportada neste navegador.', 'danger');
            return;
        }

        showLoading('Obtendo coordenadas GPS...');

        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                state.lat = pos.coords.latitude;
                state.lon = pos.coords.longitude;
                $('#locationDisplay').value =
                    `${state.lat.toFixed(4)}, ${state.lon.toFixed(4)}`;
                $('#btnRefresh').disabled = false;
                $('#btnRefresh').classList.add('btn-pulse');
                hideLoading();
                showToast('Posição GPS capturada com sucesso!', 'success');
                await reverseGeocode();
                await fetchWeather();
            },
            (err) => {
                hideLoading();
                const msgs = {
                    1: 'Permissão de localização negada.',
                    2: 'Posição indisponível.',
                    3: 'Tempo esgotado ao obter localização.'
                };
                showToast(msgs[err.code] || 'Erro ao obter GPS.', 'danger');
            },
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
        );
    }

    /* ---------- Submissão do campo de localização ---------- */

    async function handleLocationSubmit() {
        const value = $('#locationDisplay').value.trim();
        if (!value) return;

        // 1) Coordenadas
        const coords = isCoordinates(value);
        if (coords) {
            state.lat = coords.lat;
            state.lon = coords.lon;
            $('#locationDisplay').value = `${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}`;
            $('#btnRefresh').disabled = false;
            hideSuggestions();
            await reverseGeocode();
            await fetchWeather();
            return;
        }

        // 2) CEP (apenas números)
        const cep = isCEP(value);
        if (cep) {
            const res = await lookupCEP(cep);
            if (!res) return;
            state.lat = res.lat;
            state.lon = res.lon;
            state.location = res;
            $('#locationDisplay').value = res.label;
            $('#btnRefresh').disabled = false;
            hideSuggestions();
            await fetchWeather();
            return;
        }

        // 3) Texto livre — usa primeiro resultado das sugestões (ou busca)
        const box = $('#locationSuggestions');
        if (box._items && box._items[Math.max(state.suggestionsActive, 0)]) {
            await selectSuggestion(box._items[Math.max(state.suggestionsActive, 0)]);
            return;
        }
        const results = await searchPlaces(value);
        if (!results || !results[0]) {
            showToast('Nenhum local encontrado.', 'warning');
            return;
        }
        await selectSuggestion(results[0]);
    }

    function setupLocationInput() {
        const input = $('#locationDisplay');

        input.addEventListener('input', () => {
            const v = input.value.trim();
            clearTimeout(state.searchTimer);

            if (!v) { hideSuggestions(); return; }

            // Não buscar sugestões para coordenadas ou CEP completo
            if (isCoordinates(v) || isCEP(v)) { hideSuggestions(); return; }

            if (v.length < 3) { hideSuggestions(); return; }

            state.searchTimer = setTimeout(async () => {
                const results = await searchPlaces(v);
                if (results === null) return; // aborted
                if (!results.length) {
                    const box = $('#locationSuggestions');
                    box.innerHTML = `<div class="suggestion-empty">Nenhum local encontrado.</div>`;
                    box.hidden = false;
                    box._items = null;
                    return;
                }
                renderSuggestions(results);
            }, 450);
        });

        input.addEventListener('keydown', (e) => {
            const box = $('#locationSuggestions');
            const items = box._items;
            if (e.key === 'Enter') {
                e.preventDefault();
                handleLocationSubmit();
            } else if (e.key === 'ArrowDown' && items) {
                e.preventDefault();
                state.suggestionsActive = Math.min((state.suggestionsActive ?? -1) + 1, items.length - 1);
                updateActiveSuggestion();
            } else if (e.key === 'ArrowUp' && items) {
                e.preventDefault();
                state.suggestionsActive = Math.max((state.suggestionsActive ?? 0) - 1, 0);
                updateActiveSuggestion();
            } else if (e.key === 'Escape') {
                hideSuggestions();
            }
        });

        // Esconder sugestões ao perder foco
        input.addEventListener('blur', () => setTimeout(hideSuggestions, 150));

        // Limpar
        $('#btnLocationClear').addEventListener('click', () => {
            input.value = '';
            hideSuggestions();
            input.focus();
        });
    }

    function updateActiveSuggestion() {
        const box = $('#locationSuggestions');
        box.querySelectorAll('.suggestion-item').forEach((el, i) => {
            el.classList.toggle('active', i === state.suggestionsActive);
        });
    }

    /* ---------- Busca dos dados meteorológicos ---------- */

    async function fetchWithTimeout(url, ms = 15000) {
        const ctrl = new AbortController();
        const id = setTimeout(() => ctrl.abort(), ms);
        try {
            return await fetch(url, { signal: ctrl.signal });
        } finally {
            clearTimeout(id);
        }
    }

    function calcDewPoint(tempC, humPct) {
        const a = 17.625, b = 243.04;
        const alpha = Math.log(humPct / 100) + (a * tempC) / (b + tempC);
        return (b * alpha) / (a - alpha);
    }

    async function fetchFromOpenMeteo() {
        const params = new URLSearchParams({
            latitude: state.lat,
            longitude: state.lon,
            current: 'temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,visibility',
            hourly:  'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,cloud_cover,visibility,relative_humidity_2m',
            wind_speed_unit: 'kmh',
            timezone: 'auto',
            forecast_days: 1
        });
        const url = `${OPEN_METEO_URL}?${params.toString()}`;
        console.info('[MeteoApp] GET', url);
        const r = await fetchWithTimeout(url, 12000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const j = await r.json();
        if (!j.current) throw new Error('Resposta inválida do Open-Meteo.');
        j._source = 'Open-Meteo';
        return j;
    }

    async function fetchFromWttr() {
        const url = `${WTTR_URL}/${state.lat},${state.lon}?format=j1`;
        console.info('[MeteoApp] GET', url);
        const r = await fetchWithTimeout(url, 15000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const j = await r.json();
        return normalizeWttr(j);
    }

    function normalizeWttr(j) {
        const cc = j.current_condition && j.current_condition[0];
        if (!cc) throw new Error('Resposta inválida do wttr.in.');

        const temp = parseFloat(cc.temp_C);
        const hum  = parseFloat(cc.humidity);
        const dew  = cc.DewPointC != null
            ? parseFloat(cc.DewPointC)
            : calcDewPoint(temp, hum);

        const current = {
            temperature_2m:        temp,
            relative_humidity_2m:  hum,
            dew_point_2m:          +dew.toFixed(1),
            wind_speed_10m:        parseFloat(cc.windspeedKmph),
            wind_direction_10m:    parseFloat(cc.winddirDegree),
            wind_gusts_10m:        parseFloat(cc.WindGustKmph || cc.windspeedKmph),
            cloud_cover:           parseFloat(cc.cloudcover),
            visibility:            parseFloat(cc.visibility) * 1000
        };

        const hourly = {
            time: [], temperature_2m: [], dew_point_2m: [],
            wind_speed_10m: [], wind_direction_10m: [],
            cloud_cover: [], visibility: [], relative_humidity_2m: []
        };
        const days = j.weather || [];
        for (const day of days.slice(0, 2)) {
            for (const h of (day.hourly || [])) {
                const hh = String(h.time).padStart(4, '0');
                const label = `${day.date}T${hh.slice(0,2)}:${hh.slice(2)}`;
                const t = parseFloat(h.tempC);
                const rh = parseFloat(h.humidity);
                const dp = h.DewPointC != null ? parseFloat(h.DewPointC) : calcDewPoint(t, rh);
                hourly.time.push(label);
                hourly.temperature_2m.push(t);
                hourly.dew_point_2m.push(+dp.toFixed(1));
                hourly.wind_speed_10m.push(parseFloat(h.windspeedKmph));
                hourly.wind_direction_10m.push(parseFloat(h.winddirDegree));
                hourly.cloud_cover.push(parseFloat(h.cloudcover));
                hourly.visibility.push(parseFloat(h.visibility) * 1000);
                hourly.relative_humidity_2m.push(rh);
            }
        }
        for (const k of Object.keys(hourly)) hourly[k] = hourly[k].slice(0, 24);

        return {
            current,
            current_units: { wind_speed_10m: 'km/h' },
            hourly,
            _source: 'wttr.in'
        };
    }

    /* ---------- Orquestrador com fallback automático ---------- */

    async function fetchWeather() {
        if (state.lat == null) {
            showToast('Defina uma localização primeiro.', 'warning');
            return;
        }

        showLoading('Consultando dados meteorológicos...');
        $('#btnRefresh').classList.remove('btn-pulse');

        const providers = [
            { name: 'Open-Meteo', fn: fetchFromOpenMeteo },
            { name: 'wttr.in',    fn: fetchFromWttr }
        ];
        const preferred = sessionStorage.getItem('meteo.source');
        if (preferred) providers.sort((a, b) => (a.name === preferred ? -1 : b.name === preferred ? 1 : 0));

        let data, lastErr;
        for (const p of providers) {
            try {
                showLoading(`Consultando dados meteorológicos (${p.name})...`);
                data = await p.fn();
                sessionStorage.setItem('meteo.source', p.name);
                console.info(`[MeteoApp] sucesso via ${p.name}`);
                break;
            } catch (e) {
                console.warn(`[MeteoApp] ${p.name} falhou:`, e.message);
                lastErr = e;
            }
        }

        if (!data) {
            hideLoading();
            const msg = (lastErr && lastErr.name === 'AbortError')
                ? 'Tempo esgotado em todos os provedores.'
                : (lastErr && lastErr.message) || 'Erro desconhecido.';
            $('#statusBox').style.display = '';
            $('#statusBox').classList.remove('fade-out', 'alert-info', 'alert-success');
            $('#statusBox').classList.add('alert-danger');
            $('#statusBox').innerHTML =
                `<i class="bi bi-exclamation-triangle-fill"></i> <strong>Nenhum provedor respondeu.</strong> ${msg}`;
            showToast('Falha em todos os provedores.', 'danger');
            return;
        }

        try {
            state.data = data;
            render(data);
            $('#statusBox').classList.add('fade-out');
            setTimeout(() => { $('#statusBox').style.display = 'none'; }, 400);
            $('#summaryCards').style.display = '';
            $('#mainPanel').style.display = '';
            $('#lastUpdate').textContent =
                `Atualizado: ${new Date().toLocaleString('pt-BR')} · Fonte: ${data._source}`;
            showToast(`Dados atualizados via ${data._source}.`, 'success');
        } catch (err) {
            console.error('[MeteoApp] erro na renderização', err);
            showToast('Erro ao montar os gráficos: ' + err.message, 'danger');
        } finally {
            hideLoading();
        }
    }

    /* ---------- Renderização ---------- */

    function render(data) {
        const c = data.current;
        const cu = data.current_units || {};
        const visKm = (c.visibility ?? 0) / 1000;

        // Avaliação para piloto + banner
        const assessment = assessFlightConditions(c, visKm);
        renderFlightBanner(assessment);

        // Resumo
        $('#windSpeedVal').textContent = c.wind_speed_10m.toFixed(1);
        $('#windBeaufort').textContent =
            `${beaufort(c.wind_speed_10m)} • Raj: ${c.wind_gusts_10m?.toFixed(1) ?? '--'} km/h`;

        $('#dewPointVal').textContent = c.dew_point_2m.toFixed(1);
        $('#dewComfort').textContent = dewComfort(c.dew_point_2m, c.temperature_2m);

        $('#cloudVal').textContent = c.cloud_cover;
        $('#cloudDesc').textContent = cloudDescription(c.cloud_cover);

        $('#visVal').textContent = visKm.toFixed(1);
        $('#visDesc').textContent = visibilityDescription(visKm);

        // Bússola - rotação aponta a "agulha vermelha" (origem) para a direção da qual o vento vem
        const fromDeg = c.wind_direction_10m;
        const toDeg = (fromDeg + 180) % 360;
        $('#compassNeedle').style.transform = `rotate(${fromDeg}deg)`;
        $('#windFromDeg').textContent = fromDeg.toFixed(0);
        $('#windFromCard').textContent = degToCardinal(fromDeg);
        $('#windToDeg').textContent = toDeg.toFixed(0);
        $('#windToCard').textContent = degToCardinal(toDeg);

        // Doughnuts
        renderDoughnut('chartClouds', c.cloud_cover,
            ['#5b86e5', '#e9ecef'], `${c.cloud_cover}%`);
        const visPct = Math.min(100, Math.round((visKm / 24) * 100));
        renderDoughnut('chartVisibility', visPct,
            ['#f7971e', '#e9ecef'], `${visPct}%`);
        renderDoughnut('chartHumidity', c.relative_humidity_2m,
            ['#36d1dc', '#e9ecef'], `${c.relative_humidity_2m}%`);

        renderHourlyWind(data.hourly);
        renderHourlyDew(data.hourly);

        renderDetailsTable(c, cu, visKm, assessment);
    }

    function renderDoughnut(canvasId, value, colors, centerText) {
        const id = canvasId;
        if (state.charts[id]) state.charts[id].destroy();
        const ctx = document.getElementById(id).getContext('2d');
        state.charts[id] = new Chart(ctx, {
            type: 'doughnut',
            data: {
                datasets: [{
                    data: [value, Math.max(0, 100 - value)],
                    backgroundColor: colors,
                    borderWidth: 0,
                    cutout: '70%'
                }]
            },
            options: {
                responsive: true,
                plugins: { legend: { display: false }, tooltip: { enabled: false } }
            },
            plugins: [{
                id: 'centerText',
                afterDraw(chart) {
                    const { ctx, chartArea: { left, right, top, bottom } } = chart;
                    ctx.save();
                    ctx.font = 'bold 16px Segoe UI';
                    ctx.fillStyle = '#1e3c72';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(centerText, (left + right) / 2, (top + bottom) / 2);
                    ctx.restore();
                }
            }]
        });
    }

    function renderHourlyWind(h) {
        const id = 'chartWindSpeed';
        if (state.charts[id]) state.charts[id].destroy();
        const labels = h.time.map(t => t.slice(11, 16));
        state.charts[id] = new Chart(document.getElementById(id), {
            type: 'line',
            data: {
                labels,
                datasets: [{
                    label: 'Vento (km/h)',
                    data: h.wind_speed_10m,
                    borderColor: '#5b86e5',
                    backgroundColor: 'rgba(91,134,229,.2)',
                    tension: .35,
                    fill: true,
                    pointRadius: 0
                }]
            },
            options: {
                responsive: true,
                plugins: { legend: { display: true, position: 'bottom' } },
                scales: {
                    x: { ticks: { autoSkip: true, maxTicksLimit: 8 } },
                    y: { beginAtZero: true, title: { display: true, text: 'km/h' } }
                }
            }
        });
    }

    function renderHourlyDew(h) {
        const id = 'chartDew';
        if (state.charts[id]) state.charts[id].destroy();
        const labels = h.time.map(t => t.slice(11, 16));
        state.charts[id] = new Chart(document.getElementById(id), {
            type: 'line',
            data: {
                labels,
                datasets: [
                    {
                        label: 'Temperatura (°C)',
                        data: h.temperature_2m,
                        borderColor: '#e74c3c',
                        backgroundColor: 'transparent',
                        tension: .35,
                        pointRadius: 0
                    },
                    {
                        label: 'Ponto de Orvalho (°C)',
                        data: h.dew_point_2m,
                        borderColor: '#4facfe',
                        backgroundColor: 'rgba(79,172,254,.2)',
                        tension: .35,
                        fill: true,
                        pointRadius: 0
                    }
                ]
            },
            options: {
                responsive: true,
                plugins: { legend: { display: true, position: 'bottom' } },
                scales: {
                    x: { ticks: { autoSkip: true, maxTicksLimit: 8 } },
                    y: { title: { display: true, text: '°C' } }
                }
            }
        });
    }

    function renderDetailsTable(c, cu, visKm, assessment) {
        const fromDeg = c.wind_direction_10m;
        const toDeg = (fromDeg + 180) % 360;
        const rows = [
            ['Velocidade do vento', c.wind_speed_10m.toFixed(1), cu.wind_speed_10m || 'km/h', beaufort(c.wind_speed_10m)],
            ['Rajadas',             (c.wind_gusts_10m ?? 0).toFixed(1), 'km/h', '—'],
            ['Direção (origem)',    fromDeg.toFixed(0), '°', degToCardinal(fromDeg)],
            ['Direção (destino)',   toDeg.toFixed(0),   '°', degToCardinal(toDeg)],
            ['Temperatura',         c.temperature_2m.toFixed(1), '°C', '—'],
            ['Ponto de orvalho',    c.dew_point_2m.toFixed(1), '°C', dewComfort(c.dew_point_2m, c.temperature_2m)],
            ['Umidade relativa',    c.relative_humidity_2m, '%', '—'],
            ['Cobertura de nuvens', c.cloud_cover, '%', cloudDescription(c.cloud_cover)],
            ['Visibilidade',        visKm.toFixed(1), 'km', visibilityDescription(visKm)]
        ];

        // Linha mesclada com o status de vôo
        const headerRow = `
            <tr class="flight-condition-row level-${assessment.level}">
                <td colspan="4">
                    <i class="bi bi-airplane-engines-fill"></i>
                    ${assessment.title} — ${assessment.badge}
                </td>
            </tr>`;

        const bodyRows = rows.map(r =>
            `<tr><td>${r[0]}</td><td><strong>${r[1]}</strong></td><td>${r[2]}</td><td>${r[3]}</td></tr>`
        ).join('');

        $('#detailsTable').innerHTML = headerRow + bodyRows;
    }

    /* ---------- Screenshot e Compartilhamento ---------- */

    async function takeScreenshot() {
        if (!state.data) {
            showToast('Capture dados meteorológicos antes de tirar o screenshot.', 'warning');
            return;
        }
        showLoading('Gerando captura da tela...');
        try {
            const target = document.getElementById('captureArea');
            target.classList.add('no-shadow-during-capture');
            const canvas = await html2canvas(target, {
                backgroundColor: '#eef2f7',
                scale: window.devicePixelRatio > 1 ? 2 : 1.5,
                useCORS: true,
                logging: false
            });
            target.classList.remove('no-shadow-during-capture');
            const dataUrl = canvas.toDataURL('image/png');

            $('#previewImage').src = dataUrl;
            $('#downloadImage').href = dataUrl;

            const c = state.data.current;
            const visKm = (c.visibility ?? 0) / 1000;
            const loc = $('#locationDisplay').value;
            const assessment = assessFlightConditions(c, visKm);
            const txt =
`Boletim Meteorológico - MeteoApp
Local: ${loc}
Atualizado: ${new Date().toLocaleString('pt-BR')}

CONDIÇÕES DE VÔO: ${assessment.title.toUpperCase()} (${assessment.badge})

• Vento: ${c.wind_speed_10m.toFixed(1)} km/h (${beaufort(c.wind_speed_10m)})
• Direção: ${c.wind_direction_10m.toFixed(0)}° (${degToCardinal(c.wind_direction_10m)} → ${degToCardinal((c.wind_direction_10m+180)%360)})
• Ponto de orvalho: ${c.dew_point_2m.toFixed(1)} °C
• Nuvens: ${c.cloud_cover}% (${cloudDescription(c.cloud_cover)})
• Visibilidade: ${visKm.toFixed(1)} km (${visibilityDescription(visKm)})`;

            $('#shareWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(txt)}`;

            $('#shareWhatsAppImage').onclick = async () => {
                try {
                    const blob = await (await fetch(dataUrl)).blob();
                    const file = new File([blob], 'meteoapp.png', { type: 'image/png' });
                    if (navigator.canShare && navigator.canShare({ files: [file] })) {
                        await navigator.share({
                            files: [file],
                            title: 'MeteoApp',
                            text: txt
                        });
                    } else {
                        showToast('Compartilhamento de imagem não suportado. Use "Baixar imagem" e envie manualmente.', 'warning');
                    }
                } catch (e) {
                    console.error(e);
                    showToast('Compartilhamento cancelado ou indisponível.', 'warning');
                }
            };

            hideLoading();
            bootstrap.Modal.getOrCreateInstance($('#shareModal')).show();
        } catch (err) {
            console.error(err);
            hideLoading();
            showToast('Erro ao capturar a tela.', 'danger');
        }
    }

    /* ---------- CodeON modal & contato ---------- */

    function isMobileDevice() {
        const ua = navigator.userAgent || '';
        return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
    }

    function openWhatsApp() {
        const phone = CONTACT.phoneIntl;
        const text  = encodeURIComponent('Olá! Estou usando o MeteoApp e gostaria de entrar em contato.');

        if (isMobileDevice()) {
            // Tenta abrir o app nativo; se não houver, o navegador cai no fallback web
            const appUrl = `whatsapp://send?phone=${phone}&text=${text}`;
            const webUrl = `https://wa.me/${phone}?text=${text}`;
            const started = Date.now();
            const fallback = setTimeout(() => {
                // Se ainda estamos na página após 1,2s, o app provavelmente não abriu
                if (document.visibilityState === 'visible' && Date.now() - started > 1100) {
                    window.open(webUrl, '_blank', 'noopener');
                }
            }, 1200);
            window.location.href = appUrl;
            // Cancela fallback se a aba ficou oculta (app abriu)
            const onHide = () => {
                if (document.visibilityState === 'hidden') clearTimeout(fallback);
                document.removeEventListener('visibilitychange', onHide);
            };
            document.addEventListener('visibilitychange', onHide);
        } else {
            // Desktop: WhatsApp Web (link oficial)
            const webUrl = `https://web.whatsapp.com/send?phone=${phone}&text=${text}`;
            window.open(webUrl, '_blank', 'noopener');
        }
    }

    function setupCodeOnModal() {
        $('#btnCodeOn').addEventListener('click', () => {
            bootstrap.Modal.getOrCreateInstance($('#codeonModal')).show();
        });
        $('#btnContactWhatsApp').addEventListener('click', openWhatsApp);
    }

    /* ---------- Inicialização ---------- */

    function init() {
        $('#btnGps').addEventListener('click', captureGPS);
        $('#btnRefresh').addEventListener('click', fetchWeather);
        $('#btnScreenshot').addEventListener('click', takeScreenshot);
        setupLocationInput();
        setupCodeOnModal();
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', App.init);
