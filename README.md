# Learn IELTS PoC V3 — Username/password + session + one-time review token

## Phạm vi

Backend Apps Script chỉ đọc/ghi workbook Vocabulary Everyday đã định danh trong Code.gs. Extent và Settings giữ nguyên schema. Người quản trị tự tạo sheet Users trong workbook này bằng hàm setupUsersSheet. Không có API đăng ký công khai, không lưu password thường. Không thay đổi scheduled tasks hoặc tạo file Drive khác. Đây là PoC một bộ tiến độ dùng chung, không phải hệ thống nhiều học viên độc lập.

## 1. Nâng cấp Apps Script từ V2

1. Mở Vocabulary Everyday > Extensions > Apps Script. Lưu bản source V2 ở máy nếu cần. Thay toàn bộ Code.gs bằng apps-script/Code.gs. Nhấn + > Script, đặt tên Auth, dán apps-script/Auth.gs. Không giữ hàm auth_/dispatch_ cũ ở file khác. appsscript.json vẫn bật Google Sheets API v4, timezone Asia/Bangkok, runtime V8; bật Services > Google Sheets API (Sheets) nếu chưa có.
2. Sinh server secret bằng `openssl rand -hex 32` trên Mac. Trong Project Settings > Script properties, tạo AUTH_SECRET và dán chuỗi hex. Không đưa secret lên GitHub, không gửi qua chat, không lưu trong Sheet. APP_TOKEN cũ không còn dùng để xác thực V3; có thể xóa sau khi đã chuyển deployment cũ sang V3 và không còn cần rollback. AUTH_SECRET khác password người dùng. Rotate secret sẽ vô hiệu mọi phiên.
3. Trong Apps Script editor chọn hàm `setupUsersSheet` rồi Run. Chỉ khi chạy hàm này, script mới tạo tab Users (nếu chưa có). Hàm kiểm tra header khi tab đã tồn tại, không ghi đè. Không expose hàm này qua Web App. Kiểm tra Users!A1:G1: User ID, Username, Password Hash, Salt, Iterations, Active, Created At. Sheet không được chia sẻ công khai; chỉ người quản trị đáng tin mới có quyền sửa. Không giấu tab như biện pháp bảo mật vì người có quyền spreadsheet vẫn có thể truy cập.
4. Tạo user tại máy local trong thư mục giải nén:
   ```bash
   node tools/create-user.cjs master
   ```
   Script dùng Node crypto để tạo mật khẩu ngẫu nhiên 24 bytes, salt 16 bytes, PBKDF2-HMAC-SHA256 600000 vòng. Lưu password được hiển thị trong password manager của riêng bạn, không paste password vào sheet, source, chat hay email. Copy riêng dòng TSV thứ hai (USR-... đến Created At) vào Users!A2 (hoặc dòng trống tiếp theo), xác minh Username duy nhất, Active là checkbox TRUE. Không chạy lại để tạo trùng username. Để đổi mật khẩu, tạo dòng mới offline với username đó, giữ User ID cũ và thay hash/salt/iterations; để thu hồi tài khoản, đặt Active FALSE. Việc thay hash, salt hoặc Active thu hồi phiên hiện có ở lần xác thực tiếp theo (khi xác thực diễn ra lúc tài khoản còn bị vô hiệu hóa). Không tái sử dụng mật khẩu của Gmail hoặc dịch vụ khác.
5. Save và Deploy > Manage deployments > Edit > New version > Deploy (hoặc New deployment > Web app). Execute as Me; Who has access Anyone nếu tài khoản cho phép và bạn chấp nhận endpoint mạng công khai. Bảo vệ mọi API dữ liệu bằng session token. Không công khai workbook. Google Sheets scope có thể rộng hơn workbook; mã chỉ truy cập đúng ID cố định. Xóa/archive các deployment V2 cũ còn truy cập được để tránh đường xác thực APP_TOKEN cũ. GET /exec chỉ trả health check, version 3, không trả dữ liệu học tập.
6. Kiểm tra login đúng/sai trên deployment thật; sau login kiểm tra getTopics/getDailyLearning. Chỉ làm bài review thật khi muốn ghi tiến độ. Các API vẫn có CORS redirect của Apps Script; kiểm thử từ origin GitHub Pages thật trước khi coi production sẵn sàng. Không dùng no-cors hay token trên URL. Không ghi log password/token. Không public Sheets.

## 2. Deploy frontend

Đưa CHỈ thư mục docs/ lên GitHub repository, bật Settings > Pages > Deploy from a branch > main > /docs. Không upload apps-script, Users, hoặc thông tin bí mật. Website yêu cầu Apps Script /exec, username và password. Sau login, token chỉ nằm trong bộ nhớ JavaScript, không localStorage, không query string. Reload yêu cầu đăng nhập lại. Nút Đăng xuất thu hồi token trên server nếu request thành công. Nếu không nhận response, token cũ có thể còn hiệu lực đến khi hết hạn hoặc bị thu hồi.

## 3. API

POST JSON dạng text/plain;charset=UTF-8 để tương thích với mô hình CORS cũ, luôn qua HTTPS.

- login: `{ "action":"login", "params":{"username":"master","password":"<password>"} }` → `{ok:true,data:{token,expiresAt,user:{id,username}}}`. Không gửi AUTH_SECRET. Các mật khẩu sai/tài khoản không hợp lệ nhận lỗi chung. Giới hạn 10 lần thử hợp lệ về hình thức trong mỗi cửa sổ 5 phút trên toàn script (PoC; người khác có thể làm cạn quota/khóa tạm, không phải rate limiter production).
- Các action `getVocabulary`, `getWordDetail`, `getTopics`, `getDailyLearning`, `getDashboard`, `addVocabulary`, `beginReview`, `submitReview`, `logout`: gửi `{action,token:"<session-token>",params:{...}}`. Session 2 giờ, có thể bị cache loại sớm; backend kiểm tra lại Users ở mỗi request. Nếu hết hạn hoặc bị thu hồi, đăng nhập lại. Không có static token bypass.
- beginReview: params `{id,mode}`. Backend tạo Screen Code hết hạn 15 phút, gắn Word ID, mode, expectedReviewCount, snapshot, phiên login đã cấp. Chỉ một mã mới nhất mỗi từ trong PoC dùng chung.
- submitReview: params `{id,mode,rating,screenCode,expectedReviewCount}`. Kiểm tra session, mã một lần, phiên bản và snapshot dưới ScriptLock. Consume mã trước batch write. Ghi các trường progress cùng lúc; kiểm tra read-back. Nếu mất response, reload trước khi thử lại, không replay mã cũ. Không ghi điểm từ request không có mã hợp lệ.
- logout: thu hồi session cache. Screen code của session đã logout không sử dụng được bằng session mới. Các phiên khác của cùng user không tự logout; disable account hoặc rotate AUTH_SECRET để thu hồi rộng hơn.

## 4. Test và giới hạn

`node --test tests/backend.test.cjs tests/auth.test.cjs` (20 tests đã pass); `python tests/browser_smoke.py` cần Playwright + Chromium (demo pass trên container). PBKDF2 triển khai JavaScript đã đối chiếu với node:crypto ở 600000 vòng, gồm Unicode/mật khẩu dài. Chưa đo hiệu năng V8 Apps Script thực tế; nếu login timeout cần đo và cân nhắc xác thực quản lý (Firebase Auth/Google Identity), không tự giảm độ mạnh băm. Session cache không đảm bảo tồn tại đủ 2 giờ, thiếu cache phải đăng nhập lại. Chưa qua kiểm toán bảo mật độc lập, không nên dùng với người dùng không tin cậy hoặc mật khẩu tái sử dụng. Không có MFA, password reset tự phục vụ, log bảo mật bền vững hoặc rate limiting theo IP. Không tạo tài khoản thật hoặc deploy tự động từ ChatGPT. Không có review history hoặc tiến độ riêng theo user; tất cả account active cùng truy cập chung Extent. Các thao tác trực tiếp trên sheet hoặc job ngoài Apps Script không chịu ScriptLock; vẫn có giới hạn race condition khi editor bên ngoài thay đổi hàng ngay giữa read/write. Nếu cần nhiều học viên độc lập, tách bảng UserWordProgress và ReviewHistory theo User ID + Word ID, chưa nằm trong V3.

Tham khảo: OWASP Password Storage Cheat Sheet (https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html); Google Apps Script Cache (https://developers.google.com/apps-script/reference/cache/cache).
