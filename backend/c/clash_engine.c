/*
 * Aeriod — Native C Clash Detection & Coordination JSON Engine
 * -----------------------------------------------------------------------
 * Reads a JSON payload from stdin describing parsed MEP BIM elements
 * (with AABB bounding boxes) and a tolerance in meters, runs sweep-and-prune
 * 3D bounding-box intersection detection in C, and emits structured JSON
 * clash candidates and telemetry on stdout.
 *
 * Zero external dependencies — compiles cleanly with:
 *   gcc -O2 -Wall -Wextra -std=c11 -o clash_engine clash_engine.c -lm
 *
 * Security notes:
 * - Bounded buffers and checked allocations everywhere.
 * - Strict finite-number checks (isfinite) on coordinates and tolerance.
 * - Full JSON string escaping on output.
 */

#define _POSIX_C_SOURCE 200809L

#include <ctype.h>
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MAX_INPUT_BYTES (32u * 1024u * 1024u)
#define MAX_ELEMENTS 50000u
#define MAX_STR_LEN 192

typedef struct {
    char id[MAX_STR_LEN];
    char globalId[MAX_STR_LEN];
    char name[MAX_STR_LEN];
    char category[32];
    char storey[MAX_STR_LEN];
    double minX, minY, minZ;
    double maxX, maxY, maxZ;
    bool hasGeometry;
    bool hasBbox;
} Element;

typedef struct {
    double toleranceMeters;
    char projectId[MAX_STR_LEN];
    char modelId[MAX_STR_LEN];
    char ownerId[MAX_STR_LEN];
    char clashRunId[MAX_STR_LEN];
    Element *elements;
    size_t count;
    size_t capacity;
} InputPayload;

static void skip_ws(const char **p) {
    while (**p && (**p == ' ' || **p == '\t' || **p == '\r' || **p == '\n')) {
        (*p)++;
    }
}

static bool parse_json_string(const char **p, char *out, size_t out_cap) {
    skip_ws(p);
    if (**p != '"') return false;
    (*p)++;
    size_t len = 0;
    while (**p && **p != '"') {
        unsigned char c = (unsigned char)**p;
        (*p)++;
        if (c == '\\') {
            char esc = **p;
            if (!esc) return false;
            (*p)++;
            switch (esc) {
                case '"':  c = '"'; break;
                case '\\': c = '\\'; break;
                case '/':  c = '/'; break;
                case 'b':  c = '\b'; break;
                case 'f':  c = '\f'; break;
                case 'n':  c = '\n'; break;
                case 'r':  c = '\r'; break;
                case 't':  c = '\t'; break;
                case 'u': {
                    /* Skip 4 hex digits safely, emit ASCII '?' for non-ASCII */
                    unsigned int code = 0;
                    for (int i = 0; i < 4; i++) {
                        char h = **p;
                        if (!isxdigit((unsigned char)h)) return false;
                        (*p)++;
                        code <<= 4;
                        if (h >= '0' && h <= '9') code |= (unsigned int)(h - '0');
                        else if (h >= 'a' && h <= 'f') code |= (unsigned int)(10 + h - 'a');
                        else code |= (unsigned int)(10 + h - 'A');
                    }
                    c = (code >= 0x20 && code <= 0x7E) ? (unsigned char)code : '?';
                    break;
                }
                default: return false;
            }
        }
        if (len + 1 < out_cap) {
            out[len++] = (char)c;
        }
    }
    if (**p != '"') return false;
    (*p)++;
    if (out_cap > 0) out[len] = '\0';
    return true;
}

static bool parse_json_number(const char **p, double *out) {
    skip_ws(p);
    char *end = NULL;
    double val = strtod(*p, &end);
    if (end == *p || !isfinite(val)) return false;
    *p = end;
    *out = val;
    return true;
}

static bool parse_json_bool(const char **p, bool *out) {
    skip_ws(p);
    if (strncmp(*p, "true", 4) == 0) {
        *p += 4;
        *out = true;
        return true;
    }
    if (strncmp(*p, "false", 5) == 0) {
        *p += 5;
        *out = false;
        return true;
    }
    return false;
}

static bool skip_json_value(const char **p) {
    skip_ws(p);
    char c = **p;
    if (c == '"') {
        char dummy[8];
        return parse_json_string(p, dummy, sizeof(dummy));
    }
    if (c == '{') {
        (*p)++;
        skip_ws(p);
        if (**p == '}') { (*p)++; return true; }
        while (**p) {
            char key[8];
            if (!parse_json_string(p, key, sizeof(key))) return false;
            skip_ws(p);
            if (**p != ':') return false;
            (*p)++;
            if (!skip_json_value(p)) return false;
            skip_ws(p);
            if (**p == ',') { (*p)++; continue; }
            if (**p == '}') { (*p)++; return true; }
            return false;
        }
        return false;
    }
    if (c == '[') {
        (*p)++;
        skip_ws(p);
        if (**p == ']') { (*p)++; return true; }
        while (**p) {
            if (!skip_json_value(p)) return false;
            skip_ws(p);
            if (**p == ',') { (*p)++; continue; }
            if (**p == ']') { (*p)++; return true; }
            return false;
        }
        return false;
    }
    if (c == 't' && strncmp(*p, "true", 4) == 0) { *p += 4; return true; }
    if (c == 'f' && strncmp(*p, "false", 5) == 0) { *p += 5; return true; }
    if (c == 'n' && strncmp(*p, "null", 4) == 0) { *p += 4; return true; }
    double num;
    return parse_json_number(p, &num);
}

static bool parse_bbox(const char **p, Element *el) {
    skip_ws(p);
    if (strncmp(*p, "null", 4) == 0) {
        *p += 4;
        el->hasBbox = false;
        return true;
    }
    if (**p != '{') return false;
    (*p)++;
    skip_ws(p);
    if (**p == '}') { (*p)++; return true; }
    int mask = 0;
    while (**p) {
        char key[32];
        if (!parse_json_string(p, key, sizeof(key))) return false;
        skip_ws(p);
        if (**p != ':') return false;
        (*p)++;
        double val = 0.0;
        if (strcmp(key, "minX") == 0) { if (!parse_json_number(p, &val)) return false; el->minX = val; mask |= 1; }
        else if (strcmp(key, "minY") == 0) { if (!parse_json_number(p, &val)) return false; el->minY = val; mask |= 2; }
        else if (strcmp(key, "minZ") == 0) { if (!parse_json_number(p, &val)) return false; el->minZ = val; mask |= 4; }
        else if (strcmp(key, "maxX") == 0) { if (!parse_json_number(p, &val)) return false; el->maxX = val; mask |= 8; }
        else if (strcmp(key, "maxY") == 0) { if (!parse_json_number(p, &val)) return false; el->maxY = val; mask |= 16; }
        else if (strcmp(key, "maxZ") == 0) { if (!parse_json_number(p, &val)) return false; el->maxZ = val; mask |= 32; }
        else { if (!skip_json_value(p)) return false; }
        skip_ws(p);
        if (**p == ',') { (*p)++; continue; }
        if (**p == '}') { (*p)++; break; }
        return false;
    }
    el->hasBbox = (mask == 63);
    return true;
}

static bool is_mep_category(const char *cat) {
    return strcmp(cat, "Mechanical") == 0 ||
           strcmp(cat, "Electrical") == 0 ||
           strcmp(cat, "Plumbing") == 0;
}

static bool parse_elements_array(const char **p, InputPayload *payload) {
    skip_ws(p);
    if (**p != '[') return false;
    (*p)++;
    skip_ws(p);
    if (**p == ']') { (*p)++; return true; }

    while (**p) {
        if (payload->count >= MAX_ELEMENTS) {
            return false;
        }
        skip_ws(p);
        if (**p != '{') return false;
        (*p)++;
        Element el;
        memset(&el, 0, sizeof(el));
        snprintf(el.storey, sizeof(el.storey), "Unassigned");

        skip_ws(p);
        if (**p != '}') {
            while (**p) {
                char key[64];
                if (!parse_json_string(p, key, sizeof(key))) return false;
                skip_ws(p);
                if (**p != ':') return false;
                (*p)++;
                if (strcmp(key, "id") == 0) {
                    if (!parse_json_string(p, el.id, sizeof(el.id))) return false;
                } else if (strcmp(key, "globalId") == 0) {
                    if (!parse_json_string(p, el.globalId, sizeof(el.globalId))) return false;
                } else if (strcmp(key, "name") == 0) {
                    if (!parse_json_string(p, el.name, sizeof(el.name))) return false;
                } else if (strcmp(key, "category") == 0) {
                    if (!parse_json_string(p, el.category, sizeof(el.category))) return false;
                } else if (strcmp(key, "storey") == 0) {
                    if (!parse_json_string(p, el.storey, sizeof(el.storey))) return false;
                } else if (strcmp(key, "hasGeometry") == 0) {
                    if (!parse_json_bool(p, &el.hasGeometry)) return false;
                } else if (strcmp(key, "bbox") == 0) {
                    if (!parse_bbox(p, &el)) return false;
                } else {
                    if (!skip_json_value(p)) return false;
                }
                skip_ws(p);
                if (**p == ',') { (*p)++; continue; }
                if (**p == '}') { (*p)++; break; }
                return false;
            }
        } else {
            (*p)++;
        }

        /* Keep only eligible MEP elements with valid bounding boxes */
        if (el.hasGeometry && el.hasBbox && is_mep_category(el.category)) {
            if (payload->count == payload->capacity) {
                size_t new_cap = payload->capacity == 0 ? 128 : payload->capacity * 2;
                if (new_cap > MAX_ELEMENTS) new_cap = MAX_ELEMENTS;
                Element *tmp = realloc(payload->elements, new_cap * sizeof(Element));
                if (!tmp) return false;
                payload->elements = tmp;
                payload->capacity = new_cap;
            }
            payload->elements[payload->count++] = el;
        }

        skip_ws(p);
        if (**p == ',') { (*p)++; continue; }
        if (**p == ']') { (*p)++; return true; }
        return false;
    }
    return false;
}

static bool parse_payload(const char *json, InputPayload *payload) {
    const char *p = json;
    skip_ws(&p);
    if (*p != '{') return false;
    p++;
    skip_ws(&p);
    if (*p == '}') return true;

    while (*p) {
        char key[64];
        if (!parse_json_string(&p, key, sizeof(key))) return false;
        skip_ws(&p);
        if (*p != ':') return false;
        p++;
        if (strcmp(key, "toleranceMeters") == 0) {
            double t = 0.001;
            if (!parse_json_number(&p, &t)) return false;
            if (t < 0.0) t = 0.0;
            if (t > 10.0) t = 10.0;
            payload->toleranceMeters = t;
        } else if (strcmp(key, "projectId") == 0) {
            if (!parse_json_string(&p, payload->projectId, sizeof(payload->projectId))) return false;
        } else if (strcmp(key, "modelId") == 0) {
            if (!parse_json_string(&p, payload->modelId, sizeof(payload->modelId))) return false;
        } else if (strcmp(key, "ownerId") == 0) {
            if (!parse_json_string(&p, payload->ownerId, sizeof(payload->ownerId))) return false;
        } else if (strcmp(key, "clashRunId") == 0) {
            if (!parse_json_string(&p, payload->clashRunId, sizeof(payload->clashRunId))) return false;
        } else if (strcmp(key, "elements") == 0) {
            if (!parse_elements_array(&p, payload)) return false;
        } else {
            if (!skip_json_value(&p)) return false;
        }
        skip_ws(&p);
        if (*p == ',') { p++; continue; }
        if (*p == '}') return true;
        return false;
    }
    return false;
}

static int compare_by_min_x(const void *a, const void *b) {
    const Element *ea = (const Element *)a;
    const Element *eb = (const Element *)b;
    if (ea->minX < eb->minX) return -1;
    if (ea->minX > eb->minX) return 1;
    return 0;
}

static void print_json_escaped(const char *s) {
    putchar('"');
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        switch (c) {
            case '"':  fputs("\\\"", stdout); break;
            case '\\': fputs("\\\\", stdout); break;
            case '\b': fputs("\\b", stdout); break;
            case '\f': fputs("\\f", stdout); break;
            case '\n': fputs("\\n", stdout); break;
            case '\r': fputs("\\r", stdout); break;
            case '\t': fputs("\\t", stdout); break;
            default:
                if (c < 0x20) {
                    fprintf(stdout, "\\u%04x", c);
                } else {
                    putchar((int)c);
                }
                break;
        }
    }
    putchar('"');
}

static double round_n(double val, int decimals) {
    double scale = pow(10.0, decimals);
    return round(val * scale) / scale;
}

static const char *assign_severity(double maxPen, double vol, const char *catA, const char *catB) {
    bool cross = strcmp(catA, catB) != 0;
    if (maxPen >= 0.15 || (cross && vol >= 0.015)) return "Critical";
    if (maxPen >= 0.06 || cross) return "High";
    if (maxPen >= 0.02) return "Medium";
    return "Low";
}

static void get_iso_timestamp(char *buf, size_t cap) {
    time_t now = time(NULL);
    struct tm tm_utc;
    gmtime_r(&now, &tm_utc);
    strftime(buf, cap, "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
}

static char *read_all_stdin(size_t *out_len) {
    size_t cap = 65536;
    size_t len = 0;
    char *buf = malloc(cap);
    if (!buf) return NULL;
    for (;;) {
        if (len + 4096 + 1 > cap) {
            if (cap >= MAX_INPUT_BYTES) {
                free(buf);
                return NULL;
            }
            size_t next = cap * 2;
            if (next > MAX_INPUT_BYTES) next = MAX_INPUT_BYTES;
            char *tmp = realloc(buf, next);
            if (!tmp) {
                free(buf);
                return NULL;
            }
            buf = tmp;
            cap = next;
        }
        size_t n = fread(buf + len, 1, cap - len - 1, stdin);
        len += n;
        if (n == 0) break;
    }
    buf[len] = '\0';
    *out_len = len;
    return buf;
}

int main(int argc, char **argv) {
    if (argc > 1 && strcmp(argv[1], "--version") == 0) {
        printf("{\"engine\":\"aeriod-c\",\"version\":\"1.0.0\",\"format\":\"json\"}\n");
        return 0;
    }

    size_t input_len = 0;
    char *input = read_all_stdin(&input_len);
    if (!input || input_len == 0) {
        fprintf(stderr, "{\"error\":\"Empty or oversized JSON input\"}\n");
        free(input);
        return 1;
    }

    InputPayload payload;
    memset(&payload, 0, sizeof(payload));
    payload.toleranceMeters = 0.001;

    if (!parse_payload(input, &payload)) {
        fprintf(stderr, "{\"error\":\"Invalid JSON payload schema\"}\n");
        free(payload.elements);
        free(input);
        return 2;
    }
    free(input);

    if (payload.count > 1) {
        qsort(payload.elements, payload.count, sizeof(Element), compare_by_min_x);
    }

    char iso_now[40];
    get_iso_timestamp(iso_now, sizeof(iso_now));

    unsigned long long pairs_evaluated = 0;
    size_t clash_count = 0;
    double tol = payload.toleranceMeters;
    unsigned int tag = (unsigned int)((unsigned long)time(NULL) & 0xFFFFu);

    fputs("{\"engine\":\"aeriod-c\",\"eligibleElementsCount\":", stdout);
    fprintf(stdout, "%zu,\"clashes\":[", payload.count);

    for (size_t i = 0; i < payload.count; i++) {
        const Element *a = &payload.elements[i];
        for (size_t j = i + 1; j < payload.count; j++) {
            const Element *b = &payload.elements[j];

            if (b->minX >= a->maxX - tol) break;
            if (strcmp(a->globalId, b->globalId) == 0) continue;

            pairs_evaluated++;

            double minX = a->minX > b->minX ? a->minX : b->minX;
            double maxX = a->maxX < b->maxX ? a->maxX : b->maxX;
            double minY = a->minY > b->minY ? a->minY : b->minY;
            double maxY = a->maxY < b->maxY ? a->maxY : b->maxY;
            double minZ = a->minZ > b->minZ ? a->minZ : b->minZ;
            double maxZ = a->maxZ < b->maxZ ? a->maxZ : b->maxZ;

            double ox = maxX - minX;
            double oy = maxY - minY;
            double oz = maxZ - minZ;

            if (ox > tol && oy > tol && oz > tol) {
                double vol = round_n(ox * oy * oz, 6);
                double maxPen = ox < oy ? ox : oy;
                if (oz < maxPen) maxPen = oz;
                maxPen = round_n(maxPen, 4);

                double cx = round_n((minX + maxX) * 0.5, 3);
                double cy = round_n((minY + maxY) * 0.5, 3);
                double cz = round_n((minZ + maxZ) * 0.5, 3);

                const char *storey = (a->storey[0] && strcmp(a->storey, "Unassigned") != 0)
                    ? a->storey
                    : (b->storey[0] && strcmp(b->storey, "Unassigned") != 0)
                        ? b->storey
                        : "Model Space";

                const char *firstCat = strcmp(a->category, b->category) <= 0 ? a->category : b->category;
                const char *secondCat = strcmp(a->category, b->category) <= 0 ? b->category : a->category;

                char pairType[80];
                snprintf(pairType, sizeof(pairType), "%s vs %s", firstCat, secondCat);

                char location[256];
                snprintf(location, sizeof(location), "%s (%.3gm, %.3gm, %.3gm)", storey, cx, cy, cz);

                char idBuf[48];
                snprintf(idBuf, sizeof(idBuf), "CL-%04zu-%04X", clash_count + 1, tag);

                const char *sev = assign_severity(maxPen, vol, a->category, b->category);

                if (clash_count > 0) putchar(',');
                fputs("{\"id\":", stdout); print_json_escaped(idBuf);
                fputs(",\"clashRunId\":", stdout); print_json_escaped(payload.clashRunId);
                fputs(",\"projectId\":", stdout); print_json_escaped(payload.projectId);
                fputs(",\"modelId\":", stdout); print_json_escaped(payload.modelId);
                fputs(",\"ownerId\":", stdout); print_json_escaped(payload.ownerId);
                fputs(",\"elementAId\":", stdout); print_json_escaped(a->id);
                fputs(",\"elementAGlobalId\":", stdout); print_json_escaped(a->globalId);
                fputs(",\"elementAName\":", stdout); print_json_escaped(a->name);
                fputs(",\"elementACategory\":", stdout); print_json_escaped(a->category);
                fputs(",\"elementBId\":", stdout); print_json_escaped(b->id);
                fputs(",\"elementBGlobalId\":", stdout); print_json_escaped(b->globalId);
                fputs(",\"elementBName\":", stdout); print_json_escaped(b->name);
                fputs(",\"elementBCategory\":", stdout); print_json_escaped(b->category);
                fputs(",\"pairType\":", stdout); print_json_escaped(pairType);
                fputs(",\"location\":", stdout); print_json_escaped(location);
                fprintf(stdout, ",\"clashCenter\":{\"x\":%.3f,\"y\":%.3f,\"z\":%.3f}", cx, cy, cz);
                fprintf(stdout,
                        ",\"intersectionBox\":{\"minX\":%.4f,\"minY\":%.4f,\"minZ\":%.4f,\"maxX\":%.4f,\"maxY\":%.4f,\"maxZ\":%.4f}",
                        round_n(minX, 4), round_n(minY, 4), round_n(minZ, 4),
                        round_n(maxX, 4), round_n(maxY, 4), round_n(maxZ, 4));
                fprintf(stdout, ",\"overlapVolume\":%.6f,\"maxPenetration\":%.4f", vol, maxPen);
                fputs(",\"severity\":", stdout); print_json_escaped(sev);
                fputs(",\"status\":\"Open\",\"detectionMethod\":\"AABB_BOUNDING_BOX_APPROXIMATION\"", stdout);
                fputs(",\"detectionDate\":", stdout); print_json_escaped(iso_now);
                putchar('}');
                clash_count++;
            }
        }
    }

    fprintf(stdout, "],\"pairsEvaluated\":%llu}\n", pairs_evaluated);
    free(payload.elements);
    return 0;
}
