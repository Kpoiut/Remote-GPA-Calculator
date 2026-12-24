import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.remotegpa.common.CourseDTO;
import com.remotegpa.common.SemesterRecordDTO;
import com.remotegpa.server.GpaService;
import java.io.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Stateless calculator for guest tabs. No student, account, session or database. */
public final class GuestCalculator {
    private final GpaService service = new GpaService();
    private final Gson gson = new Gson();

    private List<CourseDTO> courses(JsonObject p) {
        return Arrays.asList(gson.fromJson(p.get("courses"), CourseDTO[].class));
    }

    private Object evaluate(String action, JsonObject p) {
        return switch (action) {
            case "CALC_GPA" -> service.calculateGpa(courses(p));
            case "SIMULATE_TARGET" -> service.simulateTarget(
                p.get("currentCpa").getAsDouble(), p.get("earnedCredits").getAsInt(),
                p.get("remainingCredits").getAsInt(), p.get("targetCpa").getAsDouble());
            case "GET_TRANSCRIPT", "EXPORT_CSV" -> {
                List<SemesterRecordDTO> list = new ArrayList<>();
                for (var element : p.getAsJsonArray("terms")) {
                    var term = element.getAsJsonObject();
                    var g = service.calculateGpa(courses(term));
                    list.add(new SemesterRecordDTO(list.size()+1, term.get("semesterName").getAsString(),
                            "", g.getGpa10(), g.getGpa4(), g.getCountedCredits(), g.getEarnedCredits(),
                            g.getClassification(), g.getCourses()));
                }
                var transcript = service.buildTranscript("", "Khách", list);
                if (action.equals("EXPORT_CSV")) yield Map.of("csvContent", service.generateCsv(transcript));
                yield transcript;
            }
            default -> throw new IllegalArgumentException();
        };
    }

    public static void main(String[] args) throws IOException {
        var app = new GuestCalculator();
        try (var in = new BufferedReader(new InputStreamReader(System.in, UTF_8));
             var out = new PrintWriter(new OutputStreamWriter(System.out, UTF_8), true)) {
            String line;
            while ((line = in.readLine()) != null) {
                try {
                    var j = JsonParser.parseString(line).getAsJsonObject();
                    var result = app.evaluate(j.get("action").getAsString(), j.getAsJsonObject("payload"));
                    out.println(app.gson.toJson(result));
                } catch (IllegalArgumentException invalid) {
                    out.println(app.gson.toJson(Map.of("validation", String.valueOf(invalid.getMessage()))));
                } catch (RuntimeException invalid) {
                    out.println("null");
                }
            }
        }
    }
}
