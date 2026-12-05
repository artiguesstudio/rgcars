<?php
declare(strict_types=1);

// Shared runtime for the cPanel inspection API. No application secrets belong here.
const RGC_INSPECTION_MAX_IMAGE_BYTES = 8388608;
const RGC_INSPECTION_MAX_JSON_BYTES = 1048576;
const RGC_INSPECTION_WORKSHOP_EMAIL = 'taller@rgcars.com.ar';
const RGC_INSPECTION_STOCK_COLUMNS = 'id,title,brand,model,plate,year,km';

final class RgcInspectionHttpError extends RuntimeException
{
    public int $status;
    public array $details;
    public function __construct(int $status, string $message, array $details = [])
    {
        parent::__construct($message);
        $this->status = $status;
        $this->details = $details;
    }
}

function rgInspectionSettings(): array
{
    static $settings;
    if (is_array($settings)) return $settings;
    $configured = getenv('RGC_INSPECTIONS_SECRETS_FILE');
    $path = is_string($configured) && $configured !== ''
        ? $configured : dirname(__DIR__, 3) . '/rgcars-inspections-secrets.php';
    if (!is_file($path)) return $settings = [];
    $resolved = realpath($path);
    $webroot = realpath(dirname(__DIR__, 2));
    if ($resolved === false || ($webroot !== false && str_starts_with(str_replace('\\', '/', $resolved), rtrim(str_replace('\\', '/', $webroot), '/') . '/'))) {
        throw new RgcInspectionHttpError(503, 'La configuración privada del módulo debe estar fuera del directorio público.');
    }
    $loaded = require $resolved;
    if (!is_array($loaded)) throw new RgcInspectionHttpError(503, 'La configuración del módulo no es válida.');
    return $settings = $loaded;
}

function rgInspectionSetting(string $key, string $default = ''): string
{
    $environment = getenv($key);
    if (is_string($environment) && $environment !== '') return $environment;
    $value = rgInspectionSettings()[$key] ?? $default;
    return is_scalar($value) ? (string) $value : $default;
}

function rgInspectionDatabase(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) return $pdo;
    $database = rgInspectionSetting('RGC_INSPECTION_DB_NAME');
    $user = rgInspectionSetting('RGC_INSPECTION_DB_USER');
    if ($database === '' || $user === '' || !extension_loaded('pdo_mysql')) {
        throw new RgcInspectionHttpError(503, 'El almacenamiento de peritajes todavía no está configurado.');
    }
    $host = rgInspectionSetting('RGC_INSPECTION_DB_HOST', 'localhost');
    $port = rgInspectionSetting('RGC_INSPECTION_DB_PORT', '3306');
    if (!preg_match('/^[A-Za-z0-9_.-]+$/D', $host) || !preg_match('/^[A-Za-z0-9_$-]+$/D', $database) || !ctype_digit($port)) {
        throw new RgcInspectionHttpError(503, 'La conexión de peritajes no está configurada correctamente.');
    }
    $pdo = new PDO("mysql:host={$host};port={$port};dbname={$database};charset=utf8mb4", $user, rgInspectionSetting('RGC_INSPECTION_DB_PASSWORD'), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 10,
    ]);
    $pdo->exec("SET time_zone = '+00:00'");
    return $pdo;
}

function rgInspectionEncode(mixed $value): string
{
    return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
}

/** Keep empty JSON objects distinct from arrays across PHP/JS round trips. */
function rgInspectionDecode(string $json): mixed
{
    $value = json_decode($json, false, 64, JSON_THROW_ON_ERROR);
    $convert = static function (mixed $node) use (&$convert): mixed {
        if ($node instanceof stdClass) {
            $properties = get_object_vars($node);
            if ($properties === []) return new stdClass();
            return array_map($convert, $properties);
        }
        return is_array($node) ? array_map($convert, $node) : $node;
    };
    return $convert($value);
}

function rgInspectionRespond(array $body, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo rgInspectionEncode($body);
    exit;
}

function rgInspectionUuid(?string $value = null): string
{
    if ($value !== null) {
        if (!preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iD', $value)) {
            throw new RgcInspectionHttpError(400, 'Identificador de peritaje o evidencia inválido.');
        }
        return strtolower($value);
    }
    $bytes = random_bytes(16);
    $bytes[6] = chr((ord($bytes[6]) & 15) | 64);
    $bytes[8] = chr((ord($bytes[8]) & 63) | 128);
    $hex = bin2hex($bytes);
    return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
}

function rgInspectionText(mixed $value, int $limit, string $label): string
{
    if (!is_string($value) || !preg_match('//u', $value) || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', $value)
        || (function_exists('mb_strlen') ? mb_strlen($value, 'UTF-8') : strlen($value)) > $limit) {
        throw new RgcInspectionHttpError(400, $label . ' inválido.');
    }
    return trim($value);
}

function rgInspectionVehicleId(mixed $value): string
{
    if (!is_string($value) && !is_int($value)) throw new RgcInspectionHttpError(400, 'Vehículo inválido.');
    $id = rgInspectionText((string) $value, 150, 'Vehículo');
    if ($id === '') throw new RgcInspectionHttpError(400, 'Falta el vehículo.');
    return $id;
}

function rgInspectionRevision(mixed $value): int
{
    if (!is_int($value) || $value < 1 || $value > 2147483646) throw new RgcInspectionHttpError(400, 'Revisión inválida.');
    return $value;
}

function rgInspectionBearer(): string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($header === '' && function_exists('getallheaders')) {
        $headers = getallheaders();
        $header = $headers['Authorization'] ?? $headers['authorization'] ?? '';
    }
    if (!is_string($header) || strlen($header) > 16384 || !preg_match('/^Bearer\s+([^\s]+)$/iD', trim($header), $match)) {
        throw new RgcInspectionHttpError(401, 'Iniciá sesión para acceder a peritajes.');
    }
    return $match[1];
}

/** Remote calls remain explicit: this module migration retains existing Auth and inventory. */
function rgInspectionSupabase(string $path, ?string $token = null, array $query = []): array
{
    $base = rtrim(rgInspectionSetting('RGC_SUPABASE_URL', 'https://hqnthnpgiqngokyqgdsw.supabase.co'), '/');
    $anon = rgInspectionSetting('RGC_SUPABASE_ANON_KEY');
    if ($anon === '' || !preg_match('#^https://[A-Za-z0-9.-]+$#D', $base) || !extension_loaded('curl')) {
        throw new RgcInspectionHttpError(503, 'La conexión con cuentas y vehículos todavía no está configurada.');
    }
    $url = $base . $path . ($query ? '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : '');
    $curl = curl_init($url);
    $body = '';
    curl_setopt_array($curl, [
        CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 20,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => ['apikey: ' . $anon, 'Authorization: Bearer ' . ($token ?? $anon), 'Accept: application/json'],
        CURLOPT_WRITEFUNCTION => static function ($handle, string $part) use (&$body): int {
            if (strlen($body) + strlen($part) > 2097152) return 0;
            $body .= $part;
            return strlen($part);
        },
    ]);
    $ok = curl_exec($curl);
    $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if ($ok === false || $status >= 500 || $status === 0 || $status === 402 || $status === 429) {
        throw new RgcInspectionHttpError(503, 'No se pudo verificar la cuenta o el vehículo. Intentá nuevamente.');
    }
    $decoded = json_decode($body, true);
    return ['status' => $status, 'data' => is_array($decoded) ? $decoded : null];
}

function rgInspectionAuthenticate(PDO $db): array
{
    $token = rgInspectionBearer();
    $response = rgInspectionSupabase('/auth/v1/user', $token);
    $user = $response['data'];
    if ($response['status'] !== 200 || !is_array($user) || !is_string($user['id'] ?? null) || !is_string($user['email'] ?? null)) {
        throw new RgcInspectionHttpError(401, 'La sesión no es válida. Volvé a ingresar.');
    }
    $id = rgInspectionUuid($user['id']);
    $email = strtolower(trim($user['email']));
    $profile = null;
    if ($email !== RGC_INSPECTION_WORKSHOP_EMAIL) {
        $profiles = rgInspectionSupabase('/rest/v1/admin_access_profiles', $token, [
            'select' => '*', 'email' => 'eq.' . $email, 'is_active' => 'eq.true', 'limit' => '2',
        ]);
        if ($profiles['status'] !== 200 || !is_array($profiles['data'])) {
            throw new RgcInspectionHttpError(503, 'No se pudo verificar el perfil de backoffice.');
        }
        if (count($profiles['data']) === 1) $profile = $profiles['data'][0];
    }
    return rgInspectionAuthorizeIdentity($db, $id, $email, !empty($user['email_confirmed_at']), $profile) + ['token' => $token];
}

/** The profile comes from the authenticated server query, never from the browser. */
function rgInspectionAuthorizeIdentity(PDO $db, string $id, string $email, bool $confirmed, ?array $profile): array
{
    $workshop = $email === RGC_INSPECTION_WORKSHOP_EMAIL;
    $activeProfile = ($profile['is_active'] ?? false) === true
        && strtolower(trim((string) ($profile['email'] ?? ''))) === $email
        && (!isset($profile['user_id']) || $profile['user_id'] === $id);
    $admin = !$workshop && $confirmed && $activeProfile
        && ($profile['role_key'] ?? '') === 'full_admin' && ($profile['restricted'] ?? true) === false;
    $actor = ['id' => $id, 'email' => $email, 'backoffice_admin' => $admin];
    $select = $db->prepare('SELECT email,user_id,role,can_na,is_active,from_backoffice FROM rg_inspection_permissions WHERE email=?');
    $select->execute([$email]);
    $grant = $select->fetch() ?: null;
    if (!$grant && $confirmed && ($workshop || $admin)) {
        // An existing email/UUID assignment or a revocation always wins a race.
        $add = $db->prepare("INSERT INTO rg_inspection_permissions(email,user_id,role,can_na,is_active,from_backoffice)
            VALUES (?,?,'inspector',1,1,?) ON DUPLICATE KEY UPDATE email=rg_inspection_permissions.email");
        $add->execute([$email, $id, (int) $admin]);
        $select->execute([$email]);
        $grant = $select->fetch() ?: null;
    }
    if ($grant && $grant['user_id'] === null && $confirmed && ($workshop || $activeProfile) && (int) $grant['is_active'] === 1) {
        $bind = $db->prepare('UPDATE rg_inspection_permissions SET user_id=? WHERE email=? AND user_id IS NULL AND is_active=1');
        try { $bind->execute([$id, $email]); }
        catch (PDOException $error) {
            // Another email may already be bound to this UUID. Never reassign it.
            if ((int) ($error->errorInfo[1] ?? 0) !== 1062) throw $error;
        }
        $select->execute([$email]);
        $grant = $select->fetch() ?: null;
    }
    $eligible = $workshop ? $confirmed : $activeProfile;
    $actor['capabilities'] = rgInspectionGrantCapabilities($eligible ? $grant : null, $id, $admin);
    return $actor;
}

function rgInspectionGrantCapabilities(?array $grant, string $id, bool $backofficeAdmin): array
{
    $workshop = strtolower((string) ($grant['email'] ?? '')) === RGC_INSPECTION_WORKSHOP_EMAIL;
    $allowed = $grant !== null && $grant['user_id'] === $id && (int) $grant['is_active'] === 1
        && (!(int) $grant['from_backoffice'] || $backofficeAdmin);
    return [
        'can_edit' => $allowed,
        'can_approve' => $allowed && !$workshop && ($backofficeAdmin || $grant['role'] === 'admin'),
        'can_na' => $allowed && ($backofficeAdmin || (int) $grant['can_na'] === 1),
        'inspections_only' => $allowed && $workshop,
    ];
}

function rgInspectionStock(array $actor, ?string $id = null): array
{
    $table = '/rest/v1/vehicles';
    $workshopStock = '/rest/v1/rpc/rg_inspection_workshop_stock';
    $path = $actor['capabilities']['inspections_only'] ? $workshopStock : $table;
    $query = ['select' => RGC_INSPECTION_STOCK_COLUMNS, 'order' => 'id.asc', 'limit' => $id === null ? '250' : '1'];
    if ($id !== null) $query['id'] = 'eq.' . $id;
    $vehicles = [];
    do {
        $response = rgInspectionSupabase($path, $actor['token'], $query);
        // Older installations use the same availability filter with the workshop's own session.
        if ($path === $workshopStock && $response['status'] === 404 && ($response['data']['code'] ?? '') === 'PGRST202') {
            $path = $table;
            $query['status'] = 'eq.available';
            $response = rgInspectionSupabase($path, $actor['token'], $query);
        }
        if ($response['status'] !== 200 || !is_array($response['data'])) {
            throw new RgcInspectionHttpError(503, 'No se pudo consultar el stock de vehículos.');
        }
        $page = $response['data'];
        if (!$page) break;
        array_push($vehicles, ...$page);
        if ($id !== null) break;
        $lastId = rgInspectionVehicleId(end($page)['id'] ?? null);
        $cursor = 'gt.' . $lastId;
        if (($query['id'] ?? null) === $cursor) throw new RgcInspectionHttpError(503, 'No se pudo completar la lectura del stock.');
        $query['id'] = $cursor;
    } while (true);
    if ($id !== null && $vehicles && $actor['capabilities']['inspections_only']) {
        // The stock RPC authorizes the selection but does not include the trim.
        $detail = rgInspectionSupabase($table, $actor['token'], [
            'select' => 'version', 'id' => 'eq.' . $id, 'status' => 'eq.available', 'limit' => '1',
        ]);
        if ($detail['status'] !== 200 || !is_array($detail['data'])) {
            throw new RgcInspectionHttpError(503, 'No se pudo consultar la versión del vehículo.');
        }
        if (!$detail['data']) return [];
        $vehicles[0]['version'] = $detail['data'][0]['version'] ?? null;
    }
    return $vehicles;
}

function rgInspectionRemoteVehicle(string $id, ?string $token = null): ?array
{
    $response = rgInspectionSupabase('/rest/v1/vehicles', $token, ['select' => $token === null ? 'id,status' : '*', 'id' => 'eq.' . $id, 'limit' => '2']);
    if ($response['status'] !== 200) throw new RgcInspectionHttpError(503, 'No se pudo verificar el vehículo vinculado.');
    if (count($response['data'] ?? []) !== 1) return null;
    $row = $response['data'][0];
    return is_array($row) && (string) ($row['id'] ?? '') === $id ? $row : null;
}

function rgInspectionValidateOrFail(mixed $document, array $capabilities, bool $final = false): void
{
    $issues = rgInspectionValidateDocument($document, ['final' => $final, 'allowNA' => ($capabilities['can_na'] ?? false) === true]);
    if ($issues) throw new RgcInspectionHttpError(400, 'Revisá los datos del peritaje.', $issues);
}
