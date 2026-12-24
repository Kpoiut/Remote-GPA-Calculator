# Remote GPA Calculator

Ứng dụng tính GPA học kỳ, theo dõi CPA, mô phỏng điểm mục tiêu và xuất bảng điểm CSV. Có hai giao diện dùng chung quy tắc tính điểm Java, gồm **Swing qua TCP** và **web trên máy tính hoặc điện thoại**.

Phát triển từ [danhnee/Remote-GPA-Calculator](https://github.com/danhnee/Remote-GPA-Calculator). Bản này bổ sung danh mục HUTECH, lộ trình gợi ý, kiểm tra trùng môn, phiên đăng nhập có thời hạn và lưu nháp trên web.

## Chạy trên máy cá nhân

Cần JDK 17 trở lên, Maven 3.9 và Node.js 22 nếu dùng web. Chạy các lệnh tại thư mục gốc của dự án. Đặt `JAVA_HOME` trỏ tới JDK. Web dùng thư viện tích hợp của Node.js nên có thể bỏ qua bước cài gói npm.

**1. Biên dịch, kiểm thử và chuẩn bị các thư viện chạy**

```sh
mvn clean verify org.apache.maven.plugins:maven-dependency-plugin:3.8.1:copy-dependencies "-DincludeScope=runtime"
```

**2. Mở Server trong cửa sổ dòng lệnh thứ nhất**

```powershell
java "-Dfile.encoding=UTF-8" -cp "target/classes;target/dependency/*" com.remotegpa.server.GpaServer
```

Server lắng nghe TCP cổng `8888` và tạo `gpa_system.db` ở thư mục chạy. Có thể truyền thêm hai đối số, lần lượt là cổng và đường dẫn tệp SQLite. Khi dùng macOS hoặc Linux, thay dấu `;` trong classpath bằng `:`.

**3. Mở giao diện trong cửa sổ thứ hai**

- Swing trên Windows

```powershell
java "-Dfile.encoding=UTF-8" -cp "target/classes;target/dependency/*" com.remotegpa.client.LoginFrame
```

- Trình duyệt

```sh
node web/server.cjs
```

Mở toàn bộ liên kết `Local invitation` mà Node.js in ra, gồm phần sau dấu `#`. Đăng ký tài khoản để lưu dữ liệu hoặc dùng chế độ khách để thử nhanh. Chế độ khách giữ bảng tạm trong tab hiện tại. Tải lại hoặc thoát sẽ xóa dữ liệu tạm.

Nếu đã thay đổi `web/catalog.json`, hãy biên dịch lại Java và khởi động lại cả Server lẫn dịch vụ web để hai bên dùng cùng phiên bản danh mục.

## Nhập môn và tránh trùng

Chọn khóa, ngành, học kỳ để điền danh sách gợi ý hoặc nhập từng dòng tùy ý. Từ **Thêm từ danh mục**, có thể dán nhiều mã cùng lúc. Khi nhập tay, bạn có thể đặt mã trong tên như `[MAT101] Toán của mình` để nhận diện chính xác.

| Dòng thứ nhất | Dòng thứ hai | Kết quả trong cùng kỳ |
|---|---|---|
| `MAT101` | `ĐSTT` hoặc `DAI SO TUYEN TINH` | Báo trùng |
| `MAT-101` | `[MAT101] Nhóm 03` | Báo trùng |
| `COS135` | `CSDL` | Báo trùng theo quy ước viết tắt |
| `Đồ án thử` | `do-an THU!!!` | Báo trùng dù ngoài danh mục |
| `MAT101` | `JMAT101` | Giữ riêng vì có hai mã rõ ràng |
| `Anh ngữ 1` | `Anh ngữ 2` | Giữ riêng |

- Web đánh dấu dòng cần sửa. Cả Server TCP và bộ tính khách đều kiểm tra trước khi trả kết quả. Lệnh lưu có môn trùng bị từ chối trước khi ghi học kỳ. Bản nháp vẫn giữ các dòng để người dùng sửa.
- Hệ thống chuẩn hóa Unicode, hoa thường, dấu tiếng Việt, khoảng trắng và dấu phân cách. Giữ số thứ tự, dấu `+` và `#` để phân biệt tên như C++ và C#.
- Mã được chọn rõ ràng có ưu tiên cao nhất. Tên nhập tay so với tên trong danh mục và các cách viết tắt ở mục `aliases`. Đây là quy ước của ứng dụng. Nếu hai học phần cùng tên nhưng khác chương trình, hãy nhập mã riêng cho cả hai.
- Tên chỉ gồm chữ cái sau chuẩn hóa, dài từ 10 ký tự, có thể khớp khi sai một chữ nếu chỉ có một tên phù hợp. Hệ thống không đoán mã gần giống. Hai biệt danh tùy ý không có chữ hoặc mã chung có thể không được nhận ra. Dùng mã học phần khi cần chắc chắn.
- Học lại ở kỳ khác vẫn được lưu. CPA tính lần đạt cao nhất của cùng môn. Tên thiếu mã chỉ được ghép với mã đã xuất hiện nếu có đúng một mã tương ứng. Bảng điểm cũ vẫn đọc được và không bị xóa tự động.

[Danh mục dùng chung](web/catalog.json) gồm 3.227 mã và 179 chương trình khóa 2025–2026. Có 1.322 học kỳ **gợi ý** dựa trên danh mục môn và tín chỉ. Sinh viên cần đối chiếu danh sách với đăng ký thực tế, đặc biệt với môn tự chọn. Nút **Chương trình gốc** trên web mở tài liệu theo ngành, ví dụ [Công nghệ thông tin chính quy 2025](https://www.hutech.edu.vn/download/daotao/72323).

## Quy tắc điểm của ứng dụng

Điểm môn từ 0 đến 10 được làm tròn đến một chữ số thập phân theo `HALF_UP` trước khi quy đổi.

| Hệ 10 | Chữ | Hệ 4 |
|---|---|---|
| 8,5–10 | A | 4,0 |
| 7,8–8,4 | B+ | 3,5 |
| 7,0–7,7 | B | 3,0 |
| 6,3–6,9 | C+ | 2,5 |
| 5,5–6,2 | C | 2,0 |
| 4,8–5,4 | D+ | 1,5 |
| 4,0–4,7 | D | 1,0 |
| 3,0–3,9 | F+ | 0,5 |
| 0–2,9 | F | 0,0 |

GPA bằng tổng điểm hệ 4 từng môn nhân số tín chỉ tương ứng, chia tổng số tín chỉ tính GPA. F và F+ được tính vào GPA học kỳ. CPA chỉ lấy môn đạt. Các môn đánh dấu loại trừ không tham gia hai phép tính.

Ví dụ, hai môn 3 tín chỉ được 8,3 và 7,7 quy đổi thành 3,5 và 3,0. Kết quả `3.25` trên Swing được hiển thị là `3.3` trên web. Xếp loại sử dụng kết quả từ Java. Tham khảo [quy chế đào tạo](https://www.hutech.edu.vn/download/daotao/65017#page=12) và [văn bản điều chỉnh](https://www.hutech.edu.vn/download/daotao/70977).

## Kiến trúc và demo mạng

```mermaid
flowchart LR
  Swing[Java Swing] <-->|TCP 8888 / NDJSON| Server[Java Server]
  Internet[Client Internet] <-->|TLS hai chiều| Gateway[Gateway]
  Gateway <-->|TCP nội bộ| Server
  Browser[Trình duyệt] <-->|HTTP cục bộ hoặc HTTPS qua proxy| Web[Node.js]
  Web <-->|Tài khoản / TCP| Server
  Web <-->|Khách| Guest[GuestCalculator]
  Server --> Service[GpaService và CourseIdentity]
  Guest --> Service
  Server <--> DB[(SQLite)]
```

**Demo hai máy vật lý**. Máy A chạy Server. Máy B chạy Swing, nhập IPv4 LAN của máy A và cổng `8888`. Từ máy B, kiểm tra với `Test-NetConnection <IP-máy-A> -Port 8888` trong PowerShell. Đối chiếu lệnh và IP nguồn trong `server.log` của máy A. Các kiểm thử dùng localhost không thay thế bước này.

TCP dùng UTF-8, mỗi thông điệp JSON kết thúc bằng ký tự xuống dòng. Server dùng nhóm 16 luồng mặc định. Thời gian chờ đọc socket là 30 giây. Swing có thể thử lại một lần cho tác vụ đọc hoặc tính toán. Nếu không nhận được xác nhận lưu, hãy xem lại bảng điểm trước khi lưu lần nữa.

| Nhóm | Lệnh |
|---|---|
| Tài khoản | `REGISTER`, `LOGIN`, `LOGOUT` |
| Phiên và nháp | `RESUME`, `DRAFT` |
| Điểm | `CALC_GPA`, `SAVE_RECORD`, `GET_TRANSCRIPT` |
| Kế hoạch và báo cáo | `SIMULATE_TARGET`, `EXPORT_CSV` |

`courses[]` gồm `courseName`, `courseCode` tùy chọn, `credits`, `score10` và `excluded`. Lỗi đầu vào, gồm trùng môn, trả mã ứng dụng `400`. Phiên không hợp lệ trả `401`. Server lưu mã băm của token, thời hạn 24 giờ hoặc 7 ngày nếu bật ghi nhớ. Web lưu bản nháp theo tài khoản.

### Cấu hình triển khai tùy chọn

Dịch vụ web chỉ lắng nghe `127.0.0.1:18443`. Muốn giữ liên kết mời sau khi khởi động lại, cấu hình `GPA_INVITE` hoặc `web/invite.txt` với 40 ký tự hex thường ngẫu nhiên. Nếu dùng reverse proxy HTTPS, đặt `GPA_ORIGIN` hoặc `web/origin.txt` bằng địa chỉ HTTPS bên ngoài gồm cổng nếu có, không kèm đường dẫn hay dấu gạch chéo cuối. Liên kết có dạng `<origin>/#<invite>`.

Cổng TCP LAN chưa mã hóa. Không chuyển tiếp trực tiếp cổng 8888 ra Internet. Mã nguồn [Gateway](gateway/GpaGateway.java) lắng nghe trên loopback cổng 18888, yêu cầu TLS 1.3 và chứng chỉ hai chiều. Triển khai cần cấp khóa, chứng chỉ và keystore/truststore riêng. Swing bật TLS bằng thuộc tính JVM `-Dgpa.tls=true`. Kho không chứa thông tin mời, chứng chỉ cá nhân hay cấu hình dịch vụ công khai.

Đây là đồ án có tài khoản mẫu được tạo sẵn. Dùng dữ liệu thử khi demo. Trước khi vận hành cho người dùng thật cần rà soát tài khoản mẫu, bảo vệ mật khẩu và phân quyền truy cập.

## Kiểm thử

`mvn test` chạy JUnit cho quy đổi điểm, học lại, trùng môn, 1.322 học kỳ gợi ý, đăng nhập sau khởi động lại, kết nối lại và xử lý đồng thời. Dữ liệu kiểm thử được tách khỏi tệp SQLite đang dùng.

Kiểm thử giao diện tùy chọn khi web cục bộ đang chạy, dùng Python 3 và Playwright. Trên PowerShell, dán liên kết cục bộ lúc được hỏi.

```powershell
python -m pip install playwright
python -m playwright install chromium
$env:GPA_TEST_URL = Read-Host "Local invitation"
python web/tests/duplicates.py
```

Kiểm thử web chạy ở chiều rộng 390 và 1440 px, gồm nhập tự do, dán mã, sửa dòng trùng và gửi yêu cầu trực tiếp tới bộ tính khách.

Mã nguồn chính ở [src/main/java](src/main/java/com/remotegpa), kiểm thử Java ở [src/test/java](src/test/java/com/remotegpa), giao diện và dịch vụ web ở [web](web). Xem [giấy phép phông chữ và biểu tượng](web/licenses.txt).
