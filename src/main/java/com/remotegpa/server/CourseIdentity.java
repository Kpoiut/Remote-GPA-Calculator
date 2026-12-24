package com.remotegpa.server;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.remotegpa.common.CourseDTO;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;

/** Identity for comparisons only. Keep user-entered titles, credits and grades intact. */
record CourseIdentity(String code, String title) {
    private static final Map<String, String> TITLES = new HashMap<>();
    private static final Map<String, String> ALIASES = new HashMap<>();
    private static final Set<String> KNOWN = new HashSet<>();
    private static final Pattern LONG_NAME = Pattern.compile("[A-Z]{10,}");
    private static final Pattern LETTERS = Pattern.compile("[A-Z]+");
    private static final Pattern CODE = Pattern.compile("[A-Z]{2,8}[0-9]{2,5}[A-Z]?");
    private static final Pattern IN_TEXT = Pattern.compile("(?<![A-Z0-9])([A-Z]{2,8})[ ._-]*([0-9]{2,5}[A-Z]?)(?![A-Z0-9])");
    private static final Pattern ACCENTS = Pattern.compile("[\\p{M}\\p{Cf}]");
    private static final Pattern SEPARATORS = Pattern.compile("[^\\p{L}\\p{N}+#]");

    static {
        try (var reader = new InputStreamReader(Objects.requireNonNull(
                CourseIdentity.class.getResourceAsStream("/catalog.json")), StandardCharsets.UTF_8)) {
            JsonObject db = JsonParser.parseReader(reader).getAsJsonObject();
            db.getAsJsonObject("courses").entrySet().forEach(entry -> {
                String title = key(entry.getValue().getAsJsonArray().get(0).getAsString());
                TITLES.put(entry.getKey(), title);
                KNOWN.add(title);
            });
            db.getAsJsonObject("aliases").entrySet().forEach(entry ->
                ALIASES.put(key(entry.getKey()), Objects.requireNonNull(TITLES.get(entry.getValue().getAsString()))));
        } catch (IOException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    private static String fold(String text) {
        return ACCENTS.matcher(Normalizer.normalize(text, Normalizer.Form.NFKD))
                .replaceAll("").toUpperCase(Locale.ROOT).replace('Đ', 'D');
    }

    private static String key(String text) {
        String folded = fold(text);
        String compact = SEPARATORS.matcher(folded).replaceAll("");
        return compact.isEmpty() ? folded.strip() : compact;
    }

    // Only correct one edit in a long alphabetic title with one possible catalog match.
    // Never guess a code, a course level or the meaning of an arbitrary short name.
    private static String canonical(String title) {
        if (KNOWN.contains(title)) return title;
        if (ALIASES.containsKey(title)) return ALIASES.get(title);
        if (!LONG_NAME.matcher(title).matches()) return title;
        String match = null;
        for (String candidate : KNOWN) {
            if (Math.abs(candidate.length() - title.length()) > 1 || !oneEdit(title, candidate)
                    || !LETTERS.matcher(candidate).matches()) continue;
            if (match != null) return title;
            match = candidate;
        }
        return match == null ? title : match;
    }

    private static boolean oneEdit(String a, String b) {
        if (a.length() > b.length()) return oneEdit(b, a);
        int i = 0;
        while (i < a.length() && a.charAt(i) == b.charAt(i)) i++;
        if (i == a.length()) return true;
        int next = a.length() == b.length() ? i + 1 : i;
        return a.regionMatches(next, b, i + 1, a.length() - next);
    }

    private static CourseIdentity of(CourseDTO course, boolean submitting) {
        String name = course.getCourseName();
        String code = course.getCourseCode();
        if (code != null && !code.isBlank()) {
            code = code.trim().toUpperCase(Locale.ROOT);
            if (!CODE.matcher(code).matches()) throw new IllegalArgumentException("Mã học phần không hợp lệ.");
        } else {
            code = null;
            var matcher = IN_TEXT.matcher(fold(name));
            while (matcher.find()) {
                String found = matcher.group(1) + matcher.group(2);
                if (!TITLES.containsKey(found)) continue;
                if (code != null && !code.equals(found)) {
                    if (submitting) throw new IllegalArgumentException("Mỗi dòng chỉ nhập một mã môn.");
                    return new CourseIdentity(null, key(name));
                }
                code = found;
            }
        }
        String title = TITLES.get(code);
        return new CourseIdentity(code, title != null ? title : canonical(key(name)));
    }

    static void checkSemester(List<CourseDTO> courses) {
        Map<String, Integer> codes = new HashMap<>(), titles = new HashMap<>(), manual = new HashMap<>();
        for (int i = 0; i < courses.size(); i++) {
            CourseIdentity id = of(courses.get(i), true);
            Integer prior = id.code == null ? titles.get(id.title) : codes.get(id.code);
            if (prior == null) prior = manual.get(id.title);
            if (prior != null) {
                throw new IllegalArgumentException("Trùng môn ở dòng " + prior + " và " + (i + 1)
                        + ". Hãy sửa hoặc bỏ một dòng. Nếu khác môn, hãy nhập hai mã riêng.");
            }
            titles.putIfAbsent(id.title, i + 1);
            if (id.code == null) manual.put(id.title, i + 1);
            else codes.put(id.code, i + 1);
        }
    }

    /** A typed title can join one known code, but must not collapse distinct tracks. */
    static Collection<CourseDTO> bestAttempts(List<CourseDTO> passed) {
        Map<String, Set<String>> byTitle = new HashMap<>();
        List<CourseIdentity> ids = passed.stream().map(c -> of(c, false)).toList();
        for (CourseIdentity id : ids) {
            if (id.code != null) byTitle.computeIfAbsent(id.title, k -> new HashSet<>()).add(id.code);
        }
        Map<String, CourseDTO> best = new LinkedHashMap<>();
        for (int i = 0; i < passed.size(); i++) {
            CourseIdentity id = ids.get(i);
            Set<String> codes = byTitle.getOrDefault(id.title, Set.of());
            String code = id.code != null ? id.code : codes.size() == 1 ? codes.iterator().next() : null;
            String key = code == null ? "name:" + id.title : "code:" + code;
            best.merge(key, passed.get(i), (a,b) -> a.getScore10() >= b.getScore10() ? a : b);
        }
        return best.values();
    }
}
