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
        suggestionsBlurTimer: null,
        searchAbort: null,
        searchTimer: null,
        /* METAR/TAF do aeroporto mais próximo */
        mtReqSeq: 0,
        mtPanel: null,
        mtStation: null,
        mtStatus: null,
        mtCards: null,
        mtSource: null,
        mtTranslation: null,
        /* Planejamento de vôo — data/hora informada pelo usuário */
        fpDateTime: null,
        fpBtn: null,
        fpAlert: null,
        fpCards: null
    };

    const OPEN_METEO_URL  = 'https://api.open-meteo.com/v1/forecast';
    const GEO_URL         = 'https://geocoding-api.open-meteo.com/v1/reverse';
    const GEO_SEARCH_URL  = 'https://geocoding-api.open-meteo.com/v1/search';
    const NOMINATIM_URL   = 'https://nominatim.openstreetmap.org/search';
    const NOMINATIM_REV   = 'https://nominatim.openstreetmap.org/reverse';
    const VIACEP_URL      = 'https://viacep.com.br/ws';
    const WTTR_URL        = 'https://wttr.in';
    /* Fontes de aviação (METAR/TAF) — API pública MET Norway (CORS liberado) */
    const METNO_TAFMETAR_URL = 'https://api.met.no/weatherapi/tafmetar/1.0';
    /* NOAA Aviation Weather Center (sem CORS direto; usado via leitor com CORS) */
    const NOAA_METAR_URL     = 'https://aviationweather.gov/api/data/metar';
    const NOAA_TAF_URL       = 'https://aviationweather.gov/api/data/taf';
    const READER_PROXY_URL   = 'https://r.jina.ai/';
    /* VATSIM METAR (CORS liberado) — fallback apenas para METAR */
    const VATSIM_METAR_URL   = 'https://metar.vatsim.net';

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

    function escapeHtml(text) {
        if (text == null) return '';
        const div = document.createElement('div');
        div.textContent = String(text);
        return div.innerHTML;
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

    function temperatureDescription(temp) {
        if (!Number.isFinite(temp)) return '--';
        if (temp < 5)  return 'Muito frio';
        if (temp < 15) return 'Frio';
        if (temp < 23) return 'Ameno';
        if (temp < 30) return 'Quente';
        return 'Muito quente';
    }

    function pressureDescription(hpa) {
        if (!Number.isFinite(hpa)) return '--';
        if (hpa < 1009) return 'Pressão baixa';
        if (hpa > 1022) return 'Pressão alta';
        return 'Pressão normal';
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
        // Aceita 8 dígitos, opcionalmente com hífen (ex.: 01310100 ou 01310-100)
        const trimmed = value.trim();
        if (!/^\d{5}-?\d{3}$/.test(trimmed)) return null;
        return trimmed.replace(/\D/g, '');
    }

    /* ---------- Geocodificação ---------- */

    async function reverseGeocode() {
        const applyLabel = (label) => {
            const full = `${label} (${state.lat.toFixed(3)}, ${state.lon.toFixed(3)})`;
            $('#locationDisplay').value = full;
            state.location = { label: full, lat: state.lat, lon: state.lon };
        };

        // 1) Nominatim (suporta CORS e funciona em navegadores móveis)
        try {
            const url = `${NOMINATIM_REV}?lat=${state.lat}&lon=${state.lon}&format=json&addressdetails=1&zoom=12&accept-language=pt-BR`;
            const r = await fetchWithTimeout(url, 10000);
            if (r.ok) {
                const j = await r.json();
                if (j && j.address) {
                    applyLabel(nominatimLabel(j).label);
                    return;
                }
            }
        } catch (e) {
            if (e.name !== 'AbortError') {
                console.warn('[MeteoApp] Nominatim reverse falhou:', e.message);
            }
        }

        // 2) Fallback Open-Meteo
        try {
            const url = `${GEO_URL}?latitude=${state.lat}&longitude=${state.lon}&language=pt&count=1`;
            const r = await fetchWithTimeout(url, 10000);
            if (!r.ok) return;
            const j = await r.json();
            if (j.results && j.results[0]) {
                const r0 = j.results[0];
                const parts = [r0.name, r0.admin1, r0.country].filter(Boolean);
                applyLabel(parts.join(', '));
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
                    <div>${escapeHtml(it.label)}</div>
                    ${it.detail ? `<div class="small text-muted">${escapeHtml(it.detail)}</div>` : ''}
                </div>
            </div>
        `).join('');
        box.hidden = false;
        state.suggestionsActive = -1;
        // Anexa handler robusto para toque (iOS/Android) e mouse
        box.querySelectorAll('.suggestion-item').forEach((el, i) => {
            const choose = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (el.dataset.chosen) return;
                el.dataset.chosen = '1';
                clearTimeout(state.suggestionsBlurTimer);
                selectSuggestion(items[i]);
            };
            el.addEventListener('mousedown', choose);
            el.addEventListener('click', choose);
            // No toque, apenas mantém o dropdown aberto enquanto o dedo toca
            el.addEventListener('touchstart', () => {
                clearTimeout(state.suggestionsBlurTimer);
            }, { passive: true });
        });
        // Guarda referência para teclado
        box._items = items;
    }

    function hideSuggestions() {
        clearTimeout(state.suggestionsBlurTimer);
        const box = $('#locationSuggestions');
        box.hidden = true;
        box.innerHTML = '';
        box._items = null;
        state.suggestionsActive = -1;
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
        // Navegadores móveis só permitem geolocalização em contexto seguro (HTTPS)
        if (window.isSecureContext === false) {
            showToast('A geolocalização exige HTTPS no celular. Use a busca por cidade/CEP.', 'warning');
            return;
        }

        showLoading('Obtendo coordenadas GPS...');

        const onSuccess = async (pos) => {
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
        };

        const onFinalError = (err) => {
            hideLoading();
            const msgs = {
                1: 'Permissão de localização negada. Verifique as configurações do navegador/site.',
                2: 'Posição indisponível. Tente em local aberto ou use a busca por cidade/CEP.',
                3: 'Tempo esgotado ao obter localização. Tente novamente ou use a busca por cidade/CEP.'
            };
            showToast(msgs[err.code] || 'Erro ao obter GPS.', 'danger');
        };

        const options = { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 };
        navigator.geolocation.getCurrentPosition(
            onSuccess,
            (err) => {
                // Em celulares, GPS de alta precisão pode expirar em ambiente fechado:
                // tenta novamente com precisão aproximada (rede) antes de desistir.
                if (err && err.code === 3) {
                    navigator.geolocation.getCurrentPosition(
                        onSuccess,
                        onFinalError,
                        { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 }
                    );
                } else {
                    onFinalError(err);
                }
            },
            options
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

        // Esconder sugestões ao perder foco (folga maior para o toque no mobile)
        input.addEventListener('blur', () => {
            clearTimeout(state.suggestionsBlurTimer);
            state.suggestionsBlurTimer = setTimeout(hideSuggestions, 450);
        });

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
            current: 'temperature_2m,relative_humidity_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,visibility,pressure_msl',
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
            visibility:            parseFloat(cc.visibility) * 1000,
            pressure_msl:          cc.pressure != null ? parseFloat(cc.pressure) : null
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

        // Busca o METAR/TAF do aeroporto mais próximo em paralelo (não bloqueia o clima)
        loadNearestMetarTaf();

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
            // Exibe os painéis antes de desenhar os gráficos para que o Chart.js
            // calcule as dimensões corretas já no primeiro render (importante no mobile)
            $('#summaryCards').style.display = '';
            $('#mainPanel').style.display = '';
            render(data);
            $('#statusBox').classList.add('fade-out');
            setTimeout(() => { $('#statusBox').style.display = 'none'; }, 400);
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

        // Indicadores do local (temperatura e pressão)
        const temp = c.temperature_2m;
        const pressure = c.pressure_msl;
        const hasTemp = Number.isFinite(temp);
        const hasPressure = Number.isFinite(pressure);
        $('#indTempVal').textContent = hasTemp ? temp.toFixed(1) : '--';
        $('#indTempDesc').textContent = hasTemp ? temperatureDescription(temp) : 'Indisponível';
        $('#indPressureVal').textContent = hasPressure ? Math.round(pressure) : '--';
        $('#indPressureDesc').textContent = hasPressure ? pressureDescription(pressure) : 'Indisponível';

        renderHourlyWind(data.hourly);
        renderHourlyDew(data.hourly);

        renderDetailsTable(c, cu, visKm, assessment);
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
            ['Temperatura',         c.temperature_2m.toFixed(1), '°C', temperatureDescription(c.temperature_2m)],
            ['Pressão (QNH)',       Number.isFinite(c.pressure_msl) ? Math.round(c.pressure_msl) : '--', 'hPa', Number.isFinite(c.pressure_msl) ? pressureDescription(c.pressure_msl) : 'Indisponível'],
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

    function dataUrlToBlob(dataUrl) {
        const parts = String(dataUrl).split(',');
        const mimeMatch = /data:([^;]+)/.exec(parts[0] || '');
        const mime = mimeMatch ? mimeMatch[1] : 'image/png';
        const bin = atob(parts[1] || '');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }

    /* Limita a escala para não estourar o limite de canvas do Safari/iOS */
    function computeCaptureScale(width, height) {
        const desired = window.devicePixelRatio > 1 ? 2 : 1.5;
        const MAX_DIM = 4000;
        const MAX_AREA = 12e6;
        const safeW = Math.max(1, width);
        const safeH = Math.max(1, height);
        const byDim = Math.min(MAX_DIM / safeW, MAX_DIM / safeH);
        const byArea = Math.sqrt(MAX_AREA / (safeW * safeH));
        return Math.max(0.5, Math.min(desired, byDim, byArea));
    }

    async function takeScreenshot() {
        if (!state.data) {
            showToast('Capture dados meteorológicos antes de tirar o screenshot.', 'warning');
            return;
        }
        showLoading('Gerando captura da tela...');
        const target = document.getElementById('captureArea');
        const scrollX = window.scrollX;
        const scrollY = window.scrollY;
        try {
            const width = target.scrollWidth || target.offsetWidth;
            const height = target.scrollHeight || target.offsetHeight;
            const scale = computeCaptureScale(width, height);
            target.classList.add('no-shadow-during-capture');

            // No mobile o html2canvas pode capturar deslocado se a página estiver rolada
            if (window.scrollY !== 0 || window.scrollX !== 0) {
                window.scrollTo(0, 0);
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            }

            const canvas = await html2canvas(target, {
                backgroundColor: '#eef2f7',
                scale,
                useCORS: true,
                logging: false,
                scrollX: 0,
                scrollY: 0
            });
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
• Temperatura: ${c.temperature_2m.toFixed(1)} °C (${temperatureDescription(c.temperature_2m)})
• Pressão: ${Number.isFinite(c.pressure_msl) ? Math.round(c.pressure_msl) + ' hPa (' + pressureDescription(c.pressure_msl) + ')' : '--'}
• Ponto de orvalho: ${c.dew_point_2m.toFixed(1)} °C
• Nuvens: ${c.cloud_cover}% (${cloudDescription(c.cloud_cover)})
• Visibilidade: ${visKm.toFixed(1)} km (${visibilityDescription(visKm)})`;

            $('#shareWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(txt)}`;

            // Converte o dataURL em Blob de forma síncrona: o iOS exige que
            // navigator.share() seja chamado diretamente dentro do gesto do usuário
            $('#shareWhatsAppImage').onclick = async () => {
                try {
                    const blob = dataUrlToBlob(dataUrl);
                    const file = new File([blob], 'meteoapp.png', { type: 'image/png' });
                    let canShareFiles = false;
                    try {
                        canShareFiles = !!(navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
                    } catch (_) { canShareFiles = false; }

                    if (canShareFiles) {
                        await navigator.share({
                            files: [file],
                            title: 'MeteoApp',
                            text: txt
                        });
                    } else {
                        showToast('Compartilhamento de imagem não suportado. Use "Baixar imagem" e envie manualmente.', 'warning');
                    }
                } catch (e) {
                    if (e && e.name === 'AbortError') return;
                    console.error(e);
                    showToast('Compartilhamento cancelado ou indisponível.', 'warning');
                }
            };

            hideLoading();
            const modalEl = $('#shareModal');
            modalEl.addEventListener('hidden.bs.modal', () => {
                window.scrollTo(scrollX, scrollY);
            }, { once: true });
            bootstrap.Modal.getOrCreateInstance(modalEl).show();
        } catch (err) {
            console.error(err);
            hideLoading();
            showToast('Erro ao capturar a tela.', 'danger');
        } finally {
            target.classList.remove('no-shadow-during-capture');
            window.scrollTo(scrollX, scrollY);
        }
    }

    /* ---------- CodeON modal & contato ---------- */

    function openWhatsApp() {
        const phone = CONTACT.phoneIntl;
        const text  = encodeURIComponent('Olá! Estou usando o MeteoApp e gostaria de entrar em contato.');
        // wa.me é link universal: abre o app no celular e o WhatsApp Web no desktop
        const url = `https://wa.me/${phone}?text=${text}`;
        window.open(url, '_blank', 'noopener');
    }

    function setupCodeOnModal() {
        $('#btnCodeOn').addEventListener('click', () => {
            bootstrap.Modal.getOrCreateInstance($('#codeonModal')).show();
        });
        $('#btnContactWhatsApp').addEventListener('click', openWhatsApp);
    }

    /* ============================================================
       METAR/TAF — Aeroporto mais próximo do local informado
       Fontes: MET Norway (principal, CORS), NOAA (fallback) e
       VATSIM (fallback apenas para METAR).
       ============================================================ */

    const PAD2 = (n) => String(n).padStart(2, '0');

    function setupMetarTaf() {
        state.mtPanel   = $('#metarTafPanel');
        state.mtStation = $('#metarTafStation');
        state.mtStatus  = $('#metarTafStatus');
        state.mtCards   = $('#metarTafCards');
        state.mtSource  = $('#metarTafSource');
        state.mtTranslation = $('#metarTranslation');
    }

    /* ============================================================
       Planejamento de Vôo — METAR/TAF por ICAO e data/hora definidos
       pelo usuário. Fontes: MET Norway (CORS direto) e NOAA (via
       leitor com CORS) como fallback.
       ============================================================ */

    function setupFlightPlan() {
        state.fpDateTime = $('#fpDateTime');
        state.fpBtn    = $('#fpBtnConsult');
        state.fpAlert  = $('#fpNoDataAlert');
        state.fpCards  = $('#flightPlanCards');

        // Valor padrão: agora (hora local) no formato datetime-local
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const localStr =
            `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}T` +
            `${pad(now.getHours())}:${pad(now.getMinutes())}`;
        state.fpDateTime.value = localStr;

        state.fpBtn.addEventListener('click', async () => {
            await handleFlightPlanSubmit();
        });
    }

    async function fetchMetNoText(kind, ids) {
        const url = `${METNO_TAFMETAR_URL}/${kind}?icao=${ids}`;
        const r = await fetchWithTimeout(url, 15000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        return r.text();
    }

    function parseMetNoLines(text, type) {
        const map = new Map();
        for (const line of String(text || '').split(/\r?\n/)) {
            const rep = parseRawReportLine(line, type);
            if (!rep) continue;
            const prev = map.get(rep.icao);
            if (!prev || reportTimeMs(rep) >= reportTimeMs(prev)) map.set(rep.icao, rep);
        }
        return map;
    }

    async function fetchNoaaViaReader(endpoint, ids) {
        const target = `${endpoint}?ids=${ids}&format=json`;
        const url = `${READER_PROXY_URL}http://${target.replace(/^https?:\/\//i, '')}`;
        const r = await fetchWithTimeout(url, 25000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const data = parseReaderJson(await r.text());
        if (!data) return [];
        return Array.isArray(data) ? data : [data];
    }

    function normalizeNoaaReports(items, type) {
        const map = new Map();
        const isMetar = type === 'METAR';
        for (const item of items || []) {
            const icao = String(item.icaoId || '').toUpperCase();
            if (!/^[A-Z0-9]{4}$/.test(icao)) continue;
            const rawText = isMetar ? item.rawOb : item.rawTAF;
            if (!rawText) continue;
            const timeObj = isMetar
                ? (parseFlexibleTime(item.obsTime) || parseFlexibleTime(item.reportTime))
                : (parseFlexibleTime(item.issueTime) || parseFlexibleTime(item.validTimeFrom));
            const report = {
                type, icao, rawText: String(rawText).trim(), timeObj,
                validFrom: !isMetar ? parseFlexibleTime(item.validTimeFrom) : null,
                validTo: !isMetar ? parseFlexibleTime(item.validTimeTo) : null,
                mostRecent: item.mostRecent
            };
            const prev = map.get(icao);
            if (!prev || isNewerReport(report, prev)) map.set(icao, report);
        }
        return map;
    }

    /* ============================================================
       Planejamento de Vôo — METAR/TAF por local + data/hora definidos
       pelo usuário. Descobre o aeroporto mais próximo do local
       informado e consulta METAR/TAF para ele na data/hora dada.
       Fontes: MET Norway (CORS direto) e NOAA (via leitor CORS).
       ============================================================ */

    /* Consulta METAR/TAF para uma lista de aeroportos candidatos,
       retornando os relatórios cujo horário está dentro de ±3h da
       data/hora informada. */
    async function consultFlightPlanMetarTafByLocation(candidates, dateTime) {
        const selected = parseFlexibleTime(dateTime);
        if (!selected) return [];

        const ids = candidates.map(c => c.icao).join(',');
        const windowMs = 3 * 60 * 60 * 1000; // ±3 h (aproximado)

        const addIfClose = (reports) => {
            const out = [];
            for (const rep of reports) {
                const t = rep.timeObj;
                if (!t) continue;
                if (Math.abs(t - selected) <= windowMs) out.push(rep);
            }
            return out;
        };

        let reports = [];

        // 1) MET Norway — CORS direto
        try {
            const [metNoMetar, metNoTaf] = await Promise.allSettled([
                fetchMetNoText('metar', ids),
                fetchMetNoText('taf', ids)
            ]);
            if (metNoMetar.status === 'fulfilled') {
                const map = parseMetNoLines(metNoMetar.value, 'METAR');
                for (const c of candidates) {
                    const m = map.get(c.icao);
                    if (m) reports.push({ ...m, _distance: c.distanceKm });
                }
            }
            if (metNoTaf.status === 'fulfilled') {
                const map = parseMetNoLines(metNoTaf.value, 'TAF');
                for (const c of candidates) {
                    const t = map.get(c.icao);
                    if (t) reports.push({ ...t, _distance: c.distanceKm });
                }
            }
        } catch (e) {
            console.warn('[MeteoApp fp] MET Norway falhou:', e.message || e);
        }

        // 2) NOAA — via leitor com CORS (fallback)
        try {
            const [noaaMetar, noaaTaf] = await Promise.allSettled([
                fetchNoaaViaReader(NOAA_METAR_URL, ids),
                fetchNoaaViaReader(NOAA_TAF_URL, ids)
            ]);
            if (noaaMetar.status === 'fulfilled') {
                const map = normalizeNoaaReports(noaaMetar.value, 'METAR');
                for (const c of candidates) {
                    const m = map.get(c.icao);
                    if (m) reports.push({ ...m, _distance: c.distanceKm });
                }
            }
            if (noaaTaf.status === 'fulfilled') {
                const map = normalizeNoaaReports(noaaTaf.value, 'TAF');
                for (const c of candidates) {
                    const t = map.get(c.icao);
                    if (t) reports.push({ ...t, _distance: c.distanceKm });
                }
            }
        } catch (e) {
            console.warn('[MeteoApp fp] NOAA falhou:', e.message || e);
        }

        const filtered = addIfClose(reports);
        filtered.sort((a, b) => (a.timeObj?.getTime() ?? 0) - (b.timeObj?.getTime() ?? 0));
        return filtered;
    }

    async function handleFlightPlanSubmit() {
        const dateTime = state.fpDateTime.value;
        if (!dateTime) {
            showToast('Informe a data e hora.', 'warning');
            return;
        }
        if (state.lat == null || state.lon == null) {
            showToast('Defina uma localização primeiro (GPS, cidade ou CEP).', 'warning');
            return;
        }

        state.fpBtn.disabled = true;
        state.fpBtn.innerHTML = '<i class="bi bi-binoculars"></i> Consultando...';
        state.fpCards.innerHTML = '';
        state.fpAlert.style.display = 'none';
        showLoading('Buscando aeroporto mais próximo e consultando METAR/TAF...');

        try {
            // Aeroportos mais próximos do local informado
            const candidates = findNearestAirports(state.lat, state.lon, 6);
            if (!candidates.length) {
                state.fpAlert.style.display = '';
                showToast('Nenhum aeroporto próximo encontrado para este local.', 'warning');
                return;
            }

            const locLabel = $('#locationDisplay').value.trim() || `${state.lat.toFixed(3)}, ${state.lon.toFixed(3)}`;
            const nearest = candidates[0];
            showToast(`Aeroporto mais próximo: ${nearest.icao} (${formatDistance(nearest.distanceKm)})`, 'info');

            const reports = await consultFlightPlanMetarTafByLocation(candidates, dateTime);

            if (reports.length === 0) {
                state.fpAlert.style.display = '';
                showToast('Nenhum METAR/TAF encontrado para o período informado.', 'warning');
            } else {
                state.fpAlert.style.display = 'none';
                reports.forEach(r => {
                    state.fpCards.insertAdjacentHTML('beforeend', renderMetarTafCard(r, false));
                });
                showToast(`${reports.length} relatório(s) METAR/TAF carregado(s).`, 'success');
            }
        } catch (err) {
            console.error('[MeteoApp fp] falhou:', err);
            state.fpAlert.style.display = '';
            showToast('Erro ao consultar METAR/TAF: ' + (err.message || err), 'danger');
        } finally {
            hideLoading();
            state.fpBtn.disabled = false;
            state.fpBtn.innerHTML = '<i class="bi bi-search"></i> Consultar';
        }
    }

    function haversineKm(lat1, lon1, lat2, lon2) {
        const toRad = (deg) => deg * Math.PI / 180;
        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 +
                  Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
                  Math.sin(dLon / 2) ** 2;
        return 2 * 6371.0088 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function findNearestAirports(lat, lon, limit = 12) {
        const db = Array.isArray(window.METEO_AIRPORTS) ? window.METEO_AIRPORTS : [];
        const list = [];
        for (const row of db) {
            const [icao, name, municipality, aLat, aLon] = row;
            if (typeof aLat !== 'number' || typeof aLon !== 'number') continue;
            list.push({
                icao, name, municipality,
                lat: aLat, lon: aLon,
                distanceKm: haversineKm(lat, lon, aLat, aLon)
            });
        }
        list.sort((a, b) => a.distanceKm - b.distanceKm);
        return list.slice(0, limit);
    }

    function formatDistance(km) {
        if (!isFinite(km)) return '--';
        if (km < 1) return `${Math.max(1, Math.round(km * 1000))} m`;
        if (km < 10) return `${km.toFixed(1)} km`;
        return `${Math.round(km)} km`;
    }

    function formatUtcDateTime(date) {
        return `${PAD2(date.getUTCDate())}/${PAD2(date.getUTCMonth() + 1)} ` +
               `${PAD2(date.getUTCHours())}:${PAD2(date.getUTCMinutes())} UTC`;
    }

    function formatUtcShort(date) {
        return `${PAD2(date.getUTCDate())}/${PAD2(date.getUTCMonth() + 1)} ` +
               `${PAD2(date.getUTCHours())}:${PAD2(date.getUTCMinutes())}`;
    }

    function reportTimeMs(report) {
        return report && report.timeObj ? report.timeObj.getTime() : -Infinity;
    }

    /* Constrói uma data UTC a partir de dia/hora/minuto, escolhendo o mês
       mais próximo de uma data de referência (trata virada de mês/ano). */
    function closestDayTime(day, hour, minute, ref) {
        if (day < 1 || day > 31 || hour > 23 || minute > 59) return null;
        let best = null;
        for (let offset = -2; offset <= 1; offset++) {
            const d = new Date(Date.UTC(
                ref.getUTCFullYear(), ref.getUTCMonth() + offset,
                day, hour, minute, 0, 0
            ));
            if (d.getUTCDate() !== day || d.getUTCHours() !== hour || d.getUTCMinutes() !== minute) continue;
            const diff = d.getTime() - ref.getTime();
            if (diff > 2 * 864e5 || diff < -40 * 864e5) continue;
            if (best === null || Math.abs(diff) < Math.abs(best.getTime() - ref.getTime())) best = d;
        }
        return best;
    }

    function parseDayTimeToken(token) {
        const m = /^(\d{2})(\d{2})(\d{2})Z$/.exec(String(token || '').toUpperCase());
        if (!m) return null;
        return closestDayTime(+m[1], +m[2], +m[3], new Date());
    }

    /* Validade TAF no formato DDHH/DDHH (hora 24 permitida). */
    function nearestDayHour(day, hour, ref) {
        if (day < 1 || day > 31 || hour > 24) return null;
        let best = null;
        for (let offset = -2; offset <= 2; offset++) {
            const base = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + offset, day, 0, 0, 0));
            if (base.getUTCDate() !== day) continue;
            const cand = new Date(base.getTime() + hour * 3600 * 1000);
            if (best === null || Math.abs(cand - ref) < Math.abs(best - ref)) best = cand;
        }
        return best;
    }

    function parseValidityWindow(token, reference) {
        const m = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/.exec(String(token || ''));
        if (!m) return { validFrom: null, validTo: null };
        const ref = reference instanceof Date ? reference : new Date();
        const validFrom = nearestDayHour(+m[1], +m[2], ref);
        const validTo = validFrom ? nearestDayHour(+m[3], +m[4], validFrom) : null;
        return { validFrom, validTo };
    }

    function parseRawReportLine(line, defaultType) {
        let text = String(line || '').replace(/\r/g, '').trim();
        if (!text) return null;
        text = text.replace(/=+\s*$/, '').trim();
        if (!text) return null;

        const tokens = text.split(/\s+/);
        let idx = 0;
        let type = defaultType;
        const head = tokens[0].toUpperCase();
        if (head === 'METAR' || head === 'SPECI') { type = 'METAR'; idx++; }
        else if (head === 'TAF') { type = 'TAF'; idx++; }
        if (tokens[idx] && /^(AMD|COR)$/i.test(tokens[idx])) idx++;

        const icao = (tokens[idx] || '').toUpperCase();
        const timeTok = (tokens[idx + 1] || '').toUpperCase();
        if (!/^[A-Z0-9]{4}$/.test(icao) || !/^\d{6}Z$/.test(timeTok)) return null;

        const timeObj = parseDayTimeToken(timeTok);
        let validFrom = null, validTo = null;
        if (type === 'TAF') {
            const validity = parseValidityWindow(tokens[idx + 2], timeObj || new Date());
            validFrom = validity.validFrom;
            validTo = validity.validTo;
        }

        return { type, icao, rawText: text, timeObj, validFrom, validTo };
    }

    function parseMetNoLines(text, type) {
        const map = new Map();
        for (const line of String(text || '').split(/\r?\n/)) {
            const rep = parseRawReportLine(line, type);
            if (!rep) continue;
            const prev = map.get(rep.icao);
            if (!prev || reportTimeMs(rep) >= reportTimeMs(prev)) map.set(rep.icao, rep);
        }
        return map;
    }

    async function fetchMetNoText(kind, ids) {
        const url = `${METNO_TAFMETAR_URL}/${kind}?icao=${ids}`;
        const r = await fetchWithTimeout(url, 15000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        return r.text();
    }

    function parseReaderJson(text) {
        if (!text) return null;
        let body = String(text);
        const marker = 'Markdown Content:';
        const markerIdx = body.indexOf(marker);
        if (markerIdx >= 0) body = body.slice(markerIdx + marker.length);
        body = body.trim();
        if (!body) return null;
        body = body.replace(/^```(?:json)?\s*/i, '');
        const start = body.search(/[\[{]/);
        if (start < 0) return null;
        body = body.slice(start);
        const last = Math.max(body.lastIndexOf(']'), body.lastIndexOf('}'));
        if (last >= 0) body = body.slice(0, last + 1);
        try {
            return JSON.parse(body);
        } catch (_) {
            return null;
        }
    }

    /* A API da NOAA não libera CORS; usamos o leitor r.jina.ai como ponte. */
    async function fetchNoaaViaReader(endpoint, ids) {
        const target = `${endpoint}?ids=${ids}&format=json`;
        const url = `${READER_PROXY_URL}http://${target.replace(/^https?:\/\//i, '')}`;
        const r = await fetchWithTimeout(url, 25000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const data = parseReaderJson(await r.text());
        if (!data) return [];
        return Array.isArray(data) ? data : [data];
    }

    function parseFlexibleTime(value) {
        if (value == null || value === '') return null;
        const s = String(value).trim();
        if (/^\d+(\.\d+)?$/.test(s)) {
            const n = Number(s);
            if (!isFinite(n) || n <= 0) return null;
            // NOAA envia epoch em segundos
            const d = new Date(n > 1e12 ? n : n * 1000);
            return isNaN(d.getTime()) ? null : d;
        }
        const d = new Date(s.replace(' ', 'T'));
        return isNaN(d.getTime()) ? null : d;
    }

    function isNewerReport(next, prev) {
        if (next.mostRecent != null && prev.mostRecent != null &&
            next.mostRecent !== prev.mostRecent) {
            return next.mostRecent > prev.mostRecent;
        }
        return reportTimeMs(next) >= reportTimeMs(prev);
    }

    function normalizeNoaaReports(items, type) {
        const map = new Map();
        const isMetar = type === 'METAR';
        for (const item of items || []) {
            const icao = String(item.icaoId || '').toUpperCase();
            if (!/^[A-Z0-9]{4}$/.test(icao)) continue;
            const rawText = isMetar ? item.rawOb : item.rawTAF;
            if (!rawText) continue;

            const timeObj = isMetar
                ? (parseFlexibleTime(item.obsTime) || parseFlexibleTime(item.reportTime))
                : (parseFlexibleTime(item.issueTime) || parseFlexibleTime(item.validTimeFrom));

            const report = {
                type,
                icao,
                rawText: String(rawText).trim(),
                timeObj,
                validFrom: !isMetar ? parseFlexibleTime(item.validTimeFrom) : null,
                validTo: !isMetar ? parseFlexibleTime(item.validTimeTo) : null,
                mostRecent: item.mostRecent
            };
            const prev = map.get(icao);
            if (!prev || isNewerReport(report, prev)) map.set(icao, report);
        }
        return map;
    }

    async function fetchVatsimMetars(ids) {
        const url = `${VATSIM_METAR_URL}/${ids}?format=json`;
        const r = await fetchWithTimeout(url, 12000);
        if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
        const j = await r.json();
        const map = new Map();
        for (const item of (Array.isArray(j) ? j : [])) {
            const icao = String(item.id || '').toUpperCase();
            const metar = String(item.metar || '').trim();
            if (!/^[A-Z0-9]{4}$/.test(icao) || !metar) continue;
            const line = metar.toUpperCase().startsWith(icao + ' ') ? metar : `${icao} ${metar}`;
            const rep = parseRawReportLine(line, 'METAR');
            if (rep) map.set(icao, rep);
        }
        return map;
    }

    async function fetchReportsForCandidates(candidates) {
        const ids = candidates.map(c => c.icao).join(',');
        let anyResponded = false;

        const pickStation = (metars, tafs) => {
            for (const station of candidates) {
                const metar = metars.get(station.icao) || null;
                const taf = tafs.get(station.icao) || null;
                if (metar || taf) return { station, metar, taf };
            }
            return null;
        };

        // 1) MET Norway — CORS liberado
        const [metNoMetar, metNoTaf] = await Promise.allSettled([
            fetchMetNoText('metar', ids),
            fetchMetNoText('taf', ids)
        ]);
        if (metNoMetar.status === 'fulfilled' || metNoTaf.status === 'fulfilled') anyResponded = true;
        if (metNoMetar.status === 'rejected') {
            console.warn('[MeteoApp] MET Norway METAR falhou:', metNoMetar.reason?.message || metNoMetar.reason);
        }
        if (metNoTaf.status === 'rejected') {
            console.warn('[MeteoApp] MET Norway TAF falhou:', metNoTaf.reason?.message || metNoTaf.reason);
        }
        {
            const metars = metNoMetar.status === 'fulfilled'
                ? parseMetNoLines(metNoMetar.value, 'METAR') : new Map();
            const tafs = metNoTaf.status === 'fulfilled'
                ? parseMetNoLines(metNoTaf.value, 'TAF') : new Map();
            const found = pickStation(metars, tafs);
            if (found) return { ...found, source: 'MET Norway' };
        }

        // 2) NOAA Aviation Weather Center — via leitor com CORS
        const [noaaMetar, noaaTaf] = await Promise.allSettled([
            fetchNoaaViaReader(NOAA_METAR_URL, ids),
            fetchNoaaViaReader(NOAA_TAF_URL, ids)
        ]);
        if (noaaMetar.status === 'fulfilled' || noaaTaf.status === 'fulfilled') anyResponded = true;
        if (noaaMetar.status === 'rejected') {
            console.warn('[MeteoApp] NOAA METAR falhou:', noaaMetar.reason?.message || noaaMetar.reason);
        }
        if (noaaTaf.status === 'rejected') {
            console.warn('[MeteoApp] NOAA TAF falhou:', noaaTaf.reason?.message || noaaTaf.reason);
        }
        {
            const metars = noaaMetar.status === 'fulfilled'
                ? normalizeNoaaReports(noaaMetar.value, 'METAR') : new Map();
            const tafs = noaaTaf.status === 'fulfilled'
                ? normalizeNoaaReports(noaaTaf.value, 'TAF') : new Map();
            const found = pickStation(metars, tafs);
            if (found) return { ...found, source: 'NOAA' };
        }

        // 3) VATSIM — fallback somente para METAR
        try {
            const metars = await fetchVatsimMetars(ids);
            anyResponded = true;
            const found = pickStation(metars, new Map());
            if (found) return { ...found, source: 'VATSIM' };
        } catch (e) {
            console.warn('[MeteoApp] VATSIM METAR falhou:', e.message || e);
        }

        if (!anyResponded) throw new Error('Todos os provedores de METAR/TAF falharam.');
        return null;
    }

    function setMetarTafStatus(text, variant = '', loading = false) {
        const el = state.mtStatus;
        if (!el) return;
        el.className = 'metar-taf-status' + (variant ? ` is-${variant}` : '');
        if (!text) {
            el.textContent = '';
            return;
        }
        if (loading) {
            el.innerHTML = '<span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>';
            el.appendChild(document.createTextNode(text));
        } else {
            el.textContent = text;
        }
    }

    function renderMetarTafCard(report, fullWidth = false) {
        const isMetar = report.type === 'METAR';
        const typeClass = isMetar ? 'metar' : 'taf';
        const timeLabel = report.timeObj ? formatUtcDateTime(report.timeObj) : 'horário indisponível';
        const roleLabel = isMetar ? 'Observação' : 'Emissão';
        const colClass = fullWidth ? 'col-12' : 'col-12 col-lg-6';

        let validityHtml = '';
        if (!isMetar && report.validFrom && report.validTo) {
            validityHtml = `
                <div class="report-validity">
                    <i class="bi bi-calendar-range"></i>
                    Validade: ${escapeHtml(formatUtcShort(report.validFrom))} →
                    ${escapeHtml(formatUtcShort(report.validTo))} UTC
                </div>`;
        }

        return `
            <div class="${colClass}">
                <div class="metar-taf-card">
                    <div class="card-header">
                        <span class="report-type ${typeClass}">${isMetar ? 'METAR' : 'TAF'}</span>
                        <span class="report-time">${roleLabel}: ${escapeHtml(timeLabel)}</span>
                    </div>
                    <div class="card-body">
                        ${validityHtml}
                        <div class="raw-text">${escapeHtml(report.rawText)}</div>
                    </div>
                </div>
            </div>`;
    }

    /* ============================================================
       Tradução literal de METAR/TAF para português
       ============================================================ */

    const METAR_WEATHER_PHEN = {
        DZ: 'chuvisco', RA: 'chuva', SN: 'neve', SG: 'grãos de neve',
        IC: 'cristais de gelo', PL: 'pelotas de gelo', GR: 'granizo',
        GS: 'granizo pequeno', UP: 'precipitação desconhecida', BR: 'névoa úmida',
        FG: 'nevoeiro', FU: 'fumaça', VA: 'cinzas vulcânicas', DU: 'poeira',
        SA: 'areia', HZ: 'névoa seca', PY: 'spray marinho',
        PO: 'redemoinhos de poeira', SQ: 'tempestade de vento',
        FC: 'nuvem funil', SS: 'tempestade de areia', DS: 'tempestade de poeira'
    };
    const METAR_PHEN_RE = /DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS/g;

    function translateWeatherToken(tok) {
        const m = /^([+-]|VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)+)?$/.exec(tok);
        if (!m || (!m[2] && !m[3])) return null;
        const intens = m[1];
        const desc = m[2];
        const phen = m[3] || '';
        const names = (phen.match(METAR_PHEN_RE) || []).map(c => METAR_WEATHER_PHEN[c] || c);
        const base = names.join(' e ');
        let text;
        if (desc === 'TS') {
            text = base ? `trovoada com ${base}` : 'trovoada';
        } else if (desc === 'SH') {
            text = base ? `pancadas de ${base}` : 'pancadas';
        } else if (desc === 'FZ') {
            text = base ? `${base} congelante` : 'congelante';
        } else if (desc === 'BC') {
            text = base ? `${base} em bancos` : 'em bancos';
        } else if (desc === 'DR') {
            text = base ? `${base} baixo, soprado pelo vento` : 'baixo, soprado pelo vento';
        } else if (desc === 'BL') {
            text = base ? `${base} soprado pelo vento` : 'soprado pelo vento';
        } else if (desc === 'MI') {
            text = base ? `${base} raso` : 'raso';
        } else if (desc === 'PR') {
            text = base ? `${base} parcial` : 'parcial';
        } else {
            text = base;
        }
        if (intens === '-') text += ' fraca';
        else if (intens === '+') text += ' forte';
        else if (intens === 'VC') text += ' nas proximidades';
        return text;
    }

    function translateCloudToken(tok) {
        if (tok === 'NSC') return 'sem nuvens significativas';
        if (tok === 'SKC' || tok === 'CLR') return 'céu limpo';
        if (tok === 'NCD') return 'sem nuvens detectadas';
        const m = /^(FEW|SCT|BKN|OVC|VV)(\d{3}|\/\/\/)(CB|TCU)?$/.exec(tok);
        if (!m) return null;
        const coverNames = {
            FEW: 'poucas nuvens (1–2/8)',
            SCT: 'nuvens esparsas (3–4/8)',
            BKN: 'nuvens quebradas (5–7/8)',
            OVC: 'céu encoberto (8/8)',
            VV: 'visibilidade vertical'
        };
        let text;
        if (m[2] === '///') {
            text = `${coverNames[m[1]]} com altura desconhecida`;
        } else {
            const ft = parseInt(m[2], 10) * 100;
            const meters = Math.round(ft * 0.3048);
            text = `${coverNames[m[1]]} a ${ft} pés (${meters} m)`;
        }
        if (m[3] === 'CB') text += ', cumulonimbus';
        if (m[3] === 'TCU') text += ', cumulus congestus';
        return text;
    }

    function translateRvrToken(tok) {
        const m = /^R(\d{2}[LRC]?)\/([MP]?)(\d{4}|\/\/\/\/)(?:V([MP]?)(\d{4}))?([UDN])?$/.exec(tok);
        if (!m) return null;
        const fmt = (pre, val) => {
            const label = `${parseInt(val, 10)} m`;
            if (pre === 'M') return `menor que ${label}`;
            if (pre === 'P') return `maior que ${label}`;
            return label;
        };
        let text = `alcance visual da pista ${m[1]}: `;
        if (m[3] === '////') {
            text += 'indisponível';
        } else if (m[5]) {
            text += `${fmt(m[2], m[3])} a ${fmt(m[4], m[5])}`;
        } else {
            text += fmt(m[2], m[3]);
        }
        if (m[6] === 'U') text += ', aumentando';
        else if (m[6] === 'D') text += ', diminuindo';
        else if (m[6] === 'N') text += ', estável';
        return text;
    }

    function translateWindToken(tok) {
        const m = /^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/.exec(tok);
        if (!m) return null;
        const dir = m[1];
        const speed = parseInt(m[2], 10);
        const gust = m[3] != null ? parseInt(m[3], 10) : null;
        const units = { KT: ['nós', 1.852], MPS: ['m/s', 3.6], KMH: ['km/h', 1] };
        const [unitLabel, factor] = units[m[4]];
        if (dir === '000' && speed === 0 && gust == null) return 'vento calmo (0 nós)';
        const dirText = dir === 'VRB'
            ? 'direção variável'
            : `${parseInt(dir, 10)}° (${degToCardinal(parseInt(dir, 10))})`;
        let text = `vento de ${dirText} a ${speed} ${unitLabel}`;
        if (m[4] !== 'KMH') text += ` (${Math.round(speed * factor)} km/h)`;
        if (gust != null) text += `, com rajadas de ${gust} ${unitLabel}`;
        return text;
    }

    function translateVisibilityToken(tok) {
        if (tok === 'CAVOK') {
            return 'CAVOK (visibilidade de 10 km ou mais, sem nuvens abaixo de 1500 m e sem fenômenos significativos)';
        }
        if (/^\d{4}$/.test(tok)) {
            const meters = parseInt(tok, 10);
            if (meters === 9999) return 'visibilidade de 10 km ou mais';
            if (meters === 0) return 'visibilidade inferior a 50 m';
            if (meters >= 1000) return `visibilidade de ${(meters / 1000).toLocaleString('pt-BR')} km (${meters} m)`;
            return `visibilidade de ${meters} m`;
        }
        const m = /^(M|P)?(\d{1,2})?(?:(\d)\/(\d))?SM$/.exec(tok);
        if (m && (m[2] || m[3])) {
            let miles = 0;
            if (m[2]) miles += parseInt(m[2], 10);
            if (m[3]) miles += parseInt(m[3], 10) / parseInt(m[4], 10);
            const km = (miles * 1.60934).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
            const label = `${miles.toLocaleString('pt-BR')} milhas (${km} km)`;
            if (m[1] === 'M') return `visibilidade inferior a ${label}`;
            if (m[1] === 'P') return `visibilidade superior a ${label}`;
            return `visibilidade de ${label}`;
        }
        return null;
    }

    function parseMetarTemp(s) {
        if (!s) return null;
        const neg = s[0] === 'M';
        const n = parseInt(neg ? s.slice(1) : s, 10);
        if (!Number.isFinite(n)) return null;
        return neg ? -n : n;
    }

    function translateTempToken(tok) {
        const m = /^(M?\d{2})\/(M?\d{2})?$/.exec(tok);
        if (!m) return null;
        const t = parseMetarTemp(m[1]);
        const d = m[2] ? parseMetarTemp(m[2]) : null;
        if (t == null) return null;
        if (d == null) return `temperatura ${t} °C`;
        return `temperatura ${t} °C, ponto de orvalho ${d} °C`;
    }

    function translateReport(rawText) {
        const text = String(rawText || '').replace(/\r/g, '').trim().replace(/=+\s*$/, '').trim();
        if (!text) return '';
        const tokens = text.split(/\s+/);
        const phrases = [];
        let i = 0;

        if (/^(METAR|SPECI|TAF)$/i.test(tokens[i] || '')) i++;
        while (tokens[i] && /^(AMD|COR)$/i.test(tokens[i])) {
            const code = tokens[i].toUpperCase();
            phrases.push(code === 'AMD' ? 'relatório emendado (AMD)' : 'relatório corrigido (COR)');
            i++;
        }
        if (tokens[i] && /^[A-Z][A-Z0-9]{3}$/i.test(tokens[i])) {
            phrases.push(`aeródromo ${tokens[i].toUpperCase()}`);
            i++;
        }

        const dayTime = (dd, hh, mm) => `dia ${dd} às ${hh}:${mm} UTC`;
        let inChangePeriod = false;

        for (; i < tokens.length; i++) {
            const tok = tokens[i].toUpperCase();

            if (tok === 'RMK') {
                const rest = tokens.slice(i + 1).join(' ');
                phrases.push(rest ? `observações: ${rest}` : 'observações');
                break;
            }
            if (tok === 'AUTO') { phrases.push('estação automática'); continue; }
            if (tok === 'COR') { phrases.push('relatório corrigido (COR)'); continue; }
            if (tok === 'AMD') { phrases.push('relatório emendado (AMD)'); continue; }
            if (tok === 'NOSIG') { phrases.push('sem mudança significativa prevista'); continue; }
            if (tok === 'NIL') { phrases.push('informação não disponível (NIL)'); continue; }
            if (tok === 'NSW') { phrases.push('sem fenômenos meteorológicos significativos'); continue; }
            if (tok === 'TEMPO') { phrases.push('mudança temporária'); inChangePeriod = true; continue; }
            if (tok === 'BECMG') { phrases.push('mudança gradual'); inChangePeriod = true; continue; }
            if (tok === 'INTER') { phrases.push('mudança intermitente'); inChangePeriod = true; continue; }
            if (tok === 'CAVOK') { phrases.push(translateVisibilityToken(tok)); continue; }

            let m = /^PROB(\d{2})$/.exec(tok);
            if (m) { phrases.push(`probabilidade de ${parseInt(m[1], 10)}%`); inChangePeriod = true; continue; }

            m = /^FM(\d{2})(\d{2})(\d{2})$/.exec(tok);
            if (m) { phrases.push(`a partir do ${dayTime(m[1], m[2], m[3])}`); continue; }
            m = /^TL(\d{2})(\d{2})(\d{2})$/.exec(tok);
            if (m) { phrases.push(`até o ${dayTime(m[1], m[2], m[3])}`); continue; }
            m = /^AT(\d{2})(\d{2})(\d{2})$/.exec(tok);
            if (m) { phrases.push(`no ${dayTime(m[1], m[2], m[3])}`); continue; }

            m = /^(\d{2})(\d{2})\/(\d{2})(\d{2})$/.exec(tok);
            if (m) {
                const prefix = inChangePeriod ? 'período de mudança' : 'validade';
                phrases.push(`${prefix}: do dia ${m[1]} às ${m[2]}:00 UTC até o dia ${m[3]} às ${m[4]}:00 UTC`);
                continue;
            }

            m = /^(TX|TN)(M?\d{2})\/(\d{2})(\d{2})Z$/.exec(tok);
            if (m) {
                const label = m[1] === 'TX' ? 'temperatura máxima prevista' : 'temperatura mínima prevista';
                const val = parseMetarTemp(m[2]);
                phrases.push(`${label} de ${val} °C no dia ${m[3]} às ${m[4]}:00 UTC`);
                continue;
            }

            m = /^(\d{2})(\d{2})(\d{2})Z$/.exec(tok);
            if (m) {
                phrases.push(dayTime(m[1], m[2], m[3]));
                continue;
            }

            m = /^(\d{3})V(\d{3})$/.exec(tok);
            if (m) {
                phrases.push(`vento variável entre ${parseInt(m[1], 10)}° e ${parseInt(m[2], 10)}°`);
                continue;
            }

            m = /^WS(\d{3})\/(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)$/.exec(tok);
            if (m) {
                const ft = parseInt(m[1], 10) * 100;
                const windTok = `${m[2]}${m[3]}${m[4] ? 'G' + m[4] : ''}${m[5]}`;
                phrases.push(`cisalhamento de vento a ${ft} pés: ${translateWindToken(windTok)}`);
                continue;
            }

            let tr = translateWindToken(tok);
            if (tr) { phrases.push(tr); continue; }

            tr = translateRvrToken(tok);
            if (tr) { phrases.push(tr); continue; }

            if (/^RE[A-Z]{2,6}$/.test(tok)) {
                const recent = translateWeatherToken(tok.slice(2));
                if (recent) { phrases.push(`tempo recente: ${recent}`); continue; }
            }

            tr = translateWeatherToken(tok);
            if (tr) { phrases.push(`tempo presente: ${tr}`); continue; }

            tr = translateCloudToken(tok);
            if (tr) { phrases.push(tr); continue; }

            tr = translateVisibilityToken(tok);
            if (tr) { phrases.push(tr); continue; }

            tr = translateTempToken(tok);
            if (tr) { phrases.push(tr); continue; }

            if (/^QNH\d{4}$/.test(tok)) {
                phrases.push(`pressão atmosférica (QNH) ${tok.slice(3)} hPa`);
                continue;
            }
            if (/^Q\d{4}$/.test(tok)) {
                phrases.push(`pressão atmosférica (QNH) ${tok.slice(1)} hPa`);
                continue;
            }
            if (/^A\d{4}$/.test(tok)) {
                const inhg = parseInt(tok.slice(1), 10) / 100;
                const hpa = Math.round(inhg * 33.8639);
                phrases.push(`pressão atmosférica (QNH) ${inhg.toFixed(2).replace('.', ',')} inHg (${hpa} hPa)`);
                continue;
            }
            if (tok === 'WS') { phrases.push('cisalhamento de vento'); continue; }
            if (tok === '$') { phrases.push('indica manutenção no equipamento'); continue; }

            if (/^\/{3,}$/.test(tok)) {
                phrases.push('dado não disponível');
                continue;
            }

            phrases.push(`código não traduzido: ${tok}`);
        }

        return phrases.join('; ');
    }

    function setTranslationMessage(text, variant = '') {
        const el = state.mtTranslation || $('#metarTranslation');
        if (!el) return;
        el.className = 'metar-translation-content' + (variant ? ` is-${variant}` : '');
        el.textContent = text;
    }

    function renderMetarTranslation(metar, taf) {
        const el = state.mtTranslation || $('#metarTranslation');
        if (!el) return;
        const blocks = [];
        for (const rep of [metar, taf]) {
            if (!rep) continue;
            const tagClass = rep.type === 'METAR' ? 'metar' : 'taf';
            blocks.push(`
                <div class="metar-translation-block">
                    <span class="translation-tag ${tagClass}">${escapeHtml(rep.type)}</span>
                    <span>${escapeHtml(translateReport(rep.rawText))}</span>
                </div>`);
        }
        if (!blocks.length) {
            setTranslationMessage('Tradução indisponível: METAR/TAF não capturado para este local.', 'warning');
            return;
        }
        el.className = 'metar-translation-content';
        el.innerHTML = blocks.join('');
    }

    function renderMetarTaf({ station, metar, taf, source }) {
        const meta = [];
        if (station.municipality) meta.push(station.municipality);
        meta.push(`a ${formatDistance(station.distanceKm)} do local`);

        state.mtStation.style.display = '';
        state.mtStation.innerHTML = `
            <span class="airport-code">${escapeHtml(station.icao)}</span>
            <div class="airport-info">
                <div class="airport-name">${escapeHtml(station.name)}</div>
                <div class="airport-meta">${escapeHtml(meta.join(' • '))}</div>
            </div>`;
        state.mtSource.textContent = `Fonte: ${source}`;
        renderMetarTranslation(metar, taf);

        const both = Boolean(metar && taf);
        const cards = [];
        if (metar) cards.push(renderMetarTafCard(metar, !both));
        if (taf) cards.push(renderMetarTafCard(taf, !both));
        state.mtCards.innerHTML = cards.join('');

        if (!metar) setMetarTafStatus('METAR não disponível para este aeroporto.', 'warning');
        else if (!taf) setMetarTafStatus('TAF não disponível para este aeroporto.', 'warning');
        else setMetarTafStatus('');
    }

    async function loadNearestMetarTaf() {
        if (!state.mtPanel) setupMetarTaf();
        if (state.lat == null || state.lon == null) {
            state.mtPanel.style.display = 'none';
            return;
        }

        const seq = ++state.mtReqSeq;
        state.mtPanel.style.display = '';
        state.mtStation.style.display = 'none';
        state.mtStation.innerHTML = '';
        state.mtCards.innerHTML = '';
        state.mtSource.textContent = '';
        setMetarTafStatus('Localizando o aeroporto mais próximo...', '', true);
        setTranslationMessage('Aguardando captura do METAR/TAF...');

        const candidates = findNearestAirports(state.lat, state.lon, 12);
        if (!candidates.length) {
            setMetarTafStatus('Base de aeroportos indisponível.', 'error');
            setTranslationMessage('Tradução indisponível: base de aeroportos não carregada.', 'error');
            return;
        }

        try {
            const result = await fetchReportsForCandidates(candidates);
            if (seq !== state.mtReqSeq) return;
            if (!result) {
                const nearest = candidates[0];
                setMetarTafStatus(
                    `Nenhum METAR/TAF disponível para os aeroportos próximos. ` +
                    `Mais próximo: ${nearest.name} (${nearest.icao}) — ${formatDistance(nearest.distanceKm)}.`,
                    'warning'
                );
                setTranslationMessage('Tradução indisponível: nenhum METAR/TAF foi capturado para os aeroportos próximos.', 'warning');
                return;
            }
            renderMetarTaf(result);
        } catch (err) {
            if (seq !== state.mtReqSeq) return;
            console.error('[MeteoApp] METAR/TAF falhou:', err);
            setMetarTafStatus('Não foi possível consultar METAR/TAF agora. Tente atualizar.', 'error');
            setTranslationMessage('Tradução indisponível: não foi possível capturar o METAR/TAF agora.', 'error');
        }
    }

    /* ---------- Inicialização ---------- */

    function init() {
        $('#btnGps').addEventListener('click', captureGPS);
        $('#btnRefresh').addEventListener('click', fetchWeather);
        $('#btnScreenshot').addEventListener('click', takeScreenshot);
        setupLocationInput();
        setupCodeOnModal();
        setupMetarTaf();
        setupFlightPlan();
    }

    return { init };
})();

document.addEventListener('DOMContentLoaded', App.init);
