---
title: "Linux Logging Guide: Advanced Concepts"
date: 2026-12-03T14:00:00+07:00
draft: false
description: "Phần 2 của series Linux Logging: cấu hình journald storage/retention, rsyslog template/forward/queue, logrotate policy và checklist giữ log không bị mất."
tags: ["logging", "forensics", "incident-response"]
categories: ["Linux"]
---

Ở phần 1, chúng ta đã biết log nằm ở đâu, syslog chia facility/severity thế nào, rsyslog ghi file ra sao và đọc journal bằng `journalctl` như thế nào. Nhưng biết đọc log không đồng nghĩa với việc còn log để đọc. Trong production, log thường biến mất vì những lý do rất âm thầm: journald chỉ lưu trong RAM, rsyslog drop message khi collector chết, logrotate xoá bản cũ, hoặc kẻ tấn công xoá file trước khi bạn kịp thu thập.

Phần 2 không dạy lại selector, facility hay các filter `journalctl` cơ bản — những thứ đó đã có ở [phần 1](../linux_logging_guide_the_basics/). Bài này tập trung vào ba việc: **giữ** log local đủ lâu và kiểm tra được, **gửi** log ra khỏi máy một cách đáng tin cậy, và **xoá** log theo policy thay vì để đầy đĩa hoặc mất evidence (bằng chứng log).

Ví dụ xuyên suốt là `web01` (Ubuntu) gửi log SSH/auth về `collector01`. Các lệnh và config trong bài được viết cho Ubuntu/WSL2 có systemd; distro khác có thể khác đường dẫn. Đừng chạy phần lab trên production.

**Thuật ngữ nhanh:**

- *daemon*: tiến trình chạy nền.
- *collector*: máy nhận log tập trung.
- *queue*: hàng đợi message chờ gửi.
- *drop*: bỏ message khi queue đầy hoặc rate limit.
- *journal*: nhật ký nhị phân do journald quản lý.
- *retention*: thời gian/dung lượng giữ log.
- *spool*: thư mục tạm chứa message/queue chờ xử lý.
- *socket*: kênh giao tiếp local.

Các khái niệm nền như journald, rsyslog, syslog đã có ở phần 1.

> **Blue-team framing:** Câu hỏi của phần này không phải "đọc log thế nào" mà là "nếu ngày mai log biến mất, bạn có biết vì sao và lấy lại được không?"

## The Log Pipeline: Where Logs Can Disappear

Trên một host systemd, một message đi qua ba trạm:

1. **journald** nhận message từ ứng dụng, kernel và socket, rồi giữ một bản trong journal.
2. **rsyslog** đọc journal (hoặc socket), format (định dạng) message và ghi ra file text hoặc forward (chuyển tiếp) sang máy khác.
3. **collector** nhận log từ nhiều host và giữ theo policy của nó.

Song song với ba trạm đó, `logrotate` quản lý các file text local mà rsyslog tạo ra.

![Luồng log trên một host systemd: journald giữ bản local, rsyslog format và forward, collector giữ bản ở máy khác; logrotate quản lý file local](images/log-pipeline.png)
*Ba trạm giữ log và một tiến trình dọn file local. Mỗi chặng là một chỗ có thể mất log.*

| Trạm | Giữ ở đâu | Ai quyết định xoá |
| --- | --- | --- |
| journald | `/var/log/journal` (persistent) hoặc `/run/log/journal` (volatile) | `journald.conf`, `journalctl --vacuum-*` |
| rsyslog file | `/var/log/syslog`, `auth.log`, ... | `logrotate` |
| remote collector (máy khác) | SIEM (hệ thống thu thập/tương quan log) hoặc storage | policy phía collector |

Ba trạm này **độc lập**: journald có thể vẫn giữ log khi rsyslog chết, và ngược lại. Vì vậy có bốn kiểu mất log điển hình:

- Journal chỉ lưu volatile, mất sau reboot.
- Rsyslog queue đầy hoặc rate limit (giới hạn tần suất) drop message khi collector/mạng gặp sự cố.
- `logrotate` xoá bản cũ trước khi bạn kịp điều tra.
- Không có bản ở máy khác, nên xoá máy là mất toàn bộ.

Bài đi theo đúng dòng chảy này: journald giữ → rsyslog gửi → logrotate giữ bản local → checklist kiểm tra toàn pipeline. Mình đảo thứ tự so với bài nguồn (rsyslog trước journald) vì với người mới, đi từ nơi log được giữ đến nơi log được gửi dễ theo hơn.

## Journald Storage and Retention

Phần 1 đã chỉ cách đọc journal. Câu hỏi bây giờ là: log còn đó sau reboot không, ai đang xoá nó, và làm sao biết journal không bị sửa?

### Volatile and persistent storage

journald có hai cách lưu: **volatile** (`/run/log/journal`, RAM, mất khi reboot) và **persistent** (`/var/log/journal`, đĩa, còn qua reboot). `Storage=` trong `/etc/systemd/journald.conf` chọn cách lưu:

| Giá trị | Hành vi |
| --- | --- |
| `auto` | Mặc định. Dùng persistent nếu `/var/log/journal` tồn tại, ngược lại dùng volatile |
| `persistent` | Luôn lưu vào `/var/log/journal`; journald tự tạo thư mục nếu cần |
| `volatile` | Chỉ lưu trong `/run/log/journal` |
| `none` | Không lưu gì, chỉ forward |

![Hai chế độ lưu của journald: volatile trong RAM và persistent trên đĩa; persistent chịu các giới hạn retention](images/journald-model.png)
*`journald` chọn một cách lưu theo `Storage=`: volatile nằm trong RAM và mất khi reboot; persistent nằm trên đĩa và chịu ba giới hạn: `SystemMaxUse`, `MaxRetentionSec` và vacuum thủ công.*

Kiểm tra nhanh:

```console
$ journalctl --disk-usage
Archived and active journals take up 312.0M in the file system.
$ ls -ld /var/log/journal
drwxr-sr-x 2 root systemd-journal 4096 Dec  2 15:41 /var/log/journal
$ sudo journalctl --header | head -n 12
```

Nếu `ls` báo không có `/var/log/journal`, journal của bạn đang volatile hoặc chưa từng được tạo. Đây là điểm khác biệt lớn nhất giữa một máy lab và một server cần điều tra.

> **WSL:** Nếu `ps -p 1 -o comm=` không trả về `systemd`, journald không chạy và các lệnh trên sẽ không có kết quả. Bật systemd trong `/etc/wsl.conf` (`[boot]` → `systemd=true`), sau đó chạy `wsl --shutdown` rồi mở lại.

<!-- TODO ảnh WSL: chụp `journalctl --disk-usage` và `ls -ld /var/log/journal` sau khi bật persistent → images/journald-storage.png -->

### The journald.conf knobs that matter

Không cần học hết file config. Những thông số dưới đây là đủ cho hầu hết hệ thống:

| Thông số | Mặc định | Tác dụng | Khi nào đổi |
| --- | --- | --- | --- |
| `SystemMaxUse` | ~10% filesystem, tối đa 4G | Ngưỡng dung lượng journal trên đĩa | Đặt theo dung lượng đĩa/VM |
| `SystemKeepFree` | ~15% filesystem | Giữ trống đĩa | Tránh journal ăn hết đĩa |
| `MaxRetentionSec` | `0` (không giới hạn theo thời gian) | Xoá journal cũ hơn ngưỡng | Theo yêu cầu điều tra/compliance |
| `MaxFileSec` | `1month` | Thời gian tối đa của một file journal | Muốn chia nhỏ file để dễ quản lý |
| `RateLimitIntervalSec` + `RateLimitBurst` | `30s` + `10000` | Giới hạn số message trong một khoảng | Tránh drop khi brute-force |
| `ForwardToSyslog` | `no` | Chuyển tiếp message sang syslog socket | Khi muốn rsyslog ghi file/forward |

Ví dụ:

```ini
[Journal]
Storage=persistent
SystemMaxUse=2G
SystemKeepFree=5G
MaxRetentionSec=30day
RateLimitIntervalSec=30s
RateLimitBurst=10000
ForwardToSyslog=yes
```

Giải thích trade-off:

- `SystemMaxUse` là một **soft limit** (giới hạn mềm): journald cố giữ journal dưới ngưỡng, nhưng file đang ghi có thể làm vượt một chút trước khi nó vacuum phần cũ; nó không chặn ghi log ngay như **hard limit** (giới hạn cứng).
- `SystemKeepFree` bảo vệ phần còn lại của đĩa; cái nào chạm trước sẽ thắng.
- `MaxRetentionSec=30day` xoá theo thời gian; nếu chỉ đặt `SystemMaxUse`, journal có thể bị xoá sớm hơn 30 ngày khi đầy.
- `RateLimitBurst` quá thấp sẽ drop message đúng lúc có brute-force — thời điểm bạn cần log nhất.

Sau khi sửa:

```console
$ sudo systemctl restart systemd-journald
$ sudo journalctl --flush
$ journalctl --disk-usage
```

`--flush` chuyển các journal đang nằm trong `/run` xuống `/var/log` (nếu persistent), hữu ích ngay sau khi đổi `Storage`.

<!-- TODO ảnh WSL: chụp `journalctl --disk-usage` sau khi đặt SystemMaxUse=2G → images/journald-disk-usage.png -->

### Verify journal integrity

```console
$ sudo journalctl --verify
$ sudo journalctl --header | head -n 20
$ sudo journalctl --list-boots
```

- `--verify` kiểm tra tính toàn vẹn của file journal; file hỏng hoặc seal sai sẽ báo lỗi.
- `--header` cho biết journal đang đọc file nào, boot nào, trạng thái seal.
- `--list-boots` xác định boot nào còn log — quan trọng khi điều tra một sự kiện đã qua nhiều lần reboot.

Với `Seal=yes`, journald dùng forward-secure sealing (niêm phong) để phát hiện sửa đổi. Nói rõ giới hạn: sealing **không chống được root xoá cả file**, và không cứu được journal đã bị vacuum. Nó chỉ giúp phát hiện file bị sửa hoặc chuỗi seal bị đứt.

Vacuum thủ công (xoá bớt journal cũ):

```console
$ sudo journalctl --vacuum-size=1G
$ sudo journalctl --vacuum-time=14d
```

> **Cẩn thận:** vacuum là xoá log thật. Trước khi chạy, kiểm tra `journalctl --disk-usage` và xác nhận log đã được forward hoặc còn bản ở collector.

### Rate limiting and forwarding

Khi journald drop vì rate limit (giới hạn số message trong một khoảng), nó ghi cảnh báo vào chính journal:

```console
$ sudo journalctl -u systemd-journald | grep -i suppressed
```

Có hai cách đưa log từ journald sang rsyslog:

- `ForwardToSyslog=yes`: journald chuyển message sang syslog socket để rsyslog đọc.
- rsyslog dùng module `imjournal`: rsyslog đọc trực tiếp file journal.

Chọn **một** cách và kiểm tra không có bản trùng. Nếu vừa bật `ForwardToSyslog` vừa load `imjournal`, cùng một sự kiện có thể xuất hiện hai lần.

> **Blue-team takeaway:** Journald là bản local, không phải backup. Nếu attacker có root, họ có thể vacuum hoặc xoá `/var/log/journal`; `--verify` chỉ giúp phát hiện sửa đổi, không cứu được file đã mất. Log phải rời máy.

<!-- TODO ảnh WSL: chụp `sudo journalctl --verify` (kết quả sạch) → images/journald-verify.png -->

## Rsyslog: Templates, Forwarding and Queues

Journald giữ bản local, nhưng bản đó vẫn nằm trên máy. Rsyslog là phần đưa log ra khỏi máy; phần 1 đã nói selector/action, ở đây mình đi vào input, template, forward và queue.

### Configuration and Inputs

`/etc/rsyslog.conf` gồm ba loại dòng: **global directives** (dòng cấu hình chung: quyền file, thư mục spool, template mặc định), **modules** (thành phần mở rộng, ví dụ input/output), và **rules** (quy tắc xử lý: selector hoặc `if` + action — hành động như ghi file, forward, drop message). Các file trong `/etc/rsyslog.d/*.conf` được include theo thứ tự; message có thể khớp nhiều rule, và chỉ `stop` mới dừng xử lý. Trước khi restart, kiểm tra cú pháp:

```console
$ sudo rsyslogd -N1
rsyslogd: version 8.2312.0, config validation run (level 1)
rsyslogd: End of config validation run. Bye.
$ sudo systemctl restart rsyslog
```

Các module input quyết định log đi vào từ đâu:

| Module | Nhận log từ | Khi dùng |
| --- | --- | --- |
| `imuxsock` | Socket `/dev/log` | Log local từ ứng dụng |
| `imjournal` | Journal của systemd | Muốn đọc trực tiếp journal |
| `imklog` | Kernel | Message kernel |
| `imtcp` / `imudp` | Mạng | Nhận log từ host khác |

```rsyslog
module(load="imuxsock")
# hoặc: module(load="imjournal" StateFile="imjournal.state")
```

> **Lưu ý:** Đừng bật cả `imuxsock` và `imjournal` — cùng một sự kiện có thể bị thu hai lần. Chọn theo distro (Debian/Ubuntu: `imuxsock`; RHEL/CentOS: `imjournal`) và kiểm tra bằng `rsyslogd -N1` + log thực tế.

Muốn nhận log từ máy khác:

```rsyslog
module(load="imtcp")
input(type="imtcp" port="514")
```

Chỉ mở port này trong mạng tin cậy, giới hạn bằng firewall, và ưu tiên TLS. Mở 514 ra Internet không phải là "centralized logging", đó là một bề mặt tấn công.

### Templates: raw, file and JSON

Template (khuôn định dạng message) quyết định message được định dạng thế nào trước khi ghi file hoặc forward. Giữ `%rawmsg%` khi cần nguyên bản để điều tra; dùng JSON khi collector/SIEM cần field có cấu trúc.

Các template có sẵn:

| Template | Dùng khi |
| --- | --- |
| `RSYSLOG_TraditionalFileFormat` | Format file truyền thống, giống log cũ |
| `RSYSLOG_FileFormat` | Timestamp độ chính xác cao hơn |
| `RSYSLOG_SyslogProtocol23Format` | Format gần RFC 5424 |

Template tự định nghĩa:

```rsyslog
template(name="raw" type="string" string="%rawmsg%\n")
template(name="json" type="string" string="%jsonmesg%")
```

Một số property (biến nội dung message) hay dùng:

| Property | Ý nghĩa |
| --- | --- |
| `%timereported%` | Thời gian message được ghi nhận |
| `%hostname%` | Host gửi log |
| `%syslogtag%` | Tag/processname kèm PID |
| `%programname%` | Tên chương trình |
| `%msg%` | Nội dung message (đã trim) |
| `%rawmsg%` | Message gốc, chưa qua xử lý |
| `%syslogseverity-text%` | Tên severity (`err`, `info`, ...) |

Cách cũ là `$ActionFileDefaultTemplate`; cách hiện đại là chỉ định `template=` trên từng action:

```rsyslog
action(type="omfile" file="/var/log/web01-raw.log" template="raw")
```

Đổi template mặc định ảnh hưởng đến **mọi action không chỉ định template riêng**, nên test trên lab trước.

Gửi thử bằng `logger` (công cụ gửi message test vào syslog):

```console
$ logger -p local0.info -t tmpl "template test"
$ sudo grep "template test" /var/log/syslog
```

<!-- TODO ảnh WSL: chụp `logger` + dòng log kết quả trong `/var/log/syslog` → images/rsyslog-logger.png -->

### Forwarding: UDP, TCP, TLS and RELP

Cú pháp cũ:

- `@host` — forward qua UDP.
- `@@host:514` — forward qua TCP.

Cú pháp hiện đại:

```rsyslog
action(type="omfwd" target="collector01" port="514" protocol="tcp")
```

Ưu tiên TCP vì UDP không đảm bảo delivery và dễ mất khi mạng chập chờn. Với TLS, thêm cấu hình **stream driver** (lớp xử lý TLS của rsyslog):

```rsyslog
action(type="omfwd" target="collector01" port="6514" protocol="tcp"
       StreamDriver.Name="gtls"
       StreamDriver.Mode="1"
       StreamDriver.AuthMode="x509/name"
       StreamDriver.CAFile="/etc/rsyslog.d/ca.pem"
       StreamDriver.CertFile="/etc/rsyslog.d/web01.pem"
       StreamDriver.KeyFile="/etc/rsyslog.d/web01.key")
```

Đây chỉ là khung tham số; bạn cần PKI thật (CA — đơn vị phát hành, cert — chứng chỉ, key — khoá riêng) và cấu hình phía collector. Không dùng `AuthMode="anon"` rồi coi đó là "đã bảo mật" — TLS không xác thực chỉ mã hoá, không chống được **man-in-the-middle** (kẻ đứng giữa).

Nếu cần đảm bảo message được collector ack (xác nhận), `omrelp` (RELP — Reliable Event Logging Protocol, port 20514) là lựa chọn đáng xem; nó phức tạp hơn TCP thường nên chỉ dùng khi yêu cầu độ tin cậy cao.

Cuối cùng, đừng quên thời gian: log từ nhiều host mà lệch giờ sẽ tạo timeline sai. Kiểm tra bằng `timedatectl` và `chronyc tracking`.

### Queues: surviving a dead collector

Đây là phần quan trọng nhất của mục rsyslog. Mặc định action dùng queue trong RAM; khi collector chết hoặc mạng down, queue đầy và message bị bỏ. Disk-assisted queue — queue dùng RAM nhưng tràn ra đĩa khi cần — giúp message sống sót:

```rsyslog
action(type="omfwd" target="collector01" port="514" protocol="tcp"
       queue.type="linkedList" queue.filename="fwdq"
       queue.saveOnShutdown="on"
       action.resumeRetryCount="-1")
```

Giải thích:

- `queue.type="linkedList"` — queue linh hoạt, có thể tràn ra đĩa.
- `queue.filename="fwdq"` — tên file spool trong `$WorkDirectory` (thường `/var/spool/rsyslog`).
- `queue.saveOnShutdown="on"` — giữ queue khi rsyslog dừng.
- `action.resumeRetryCount="-1"` — retry không giới hạn khi collector chưa lên.

Trong lab, action này được bọc trong `if $programname == 'advq'` và trỏ về `127.0.0.1:5514` để không forward toàn bộ log; cấu hình lab ở cuối bài.

![Queue disk-assisted: memory queue khi collector còn sống, disk queue khi collector chết](images/rsyslog-queue.png)
*Khi collector còn sống, message đi qua memory queue; khi collector chết, queue tràn xuống đĩa và gửi lại khi collector trở lại. Queue đầy hoặc đĩa đầy thì vẫn mất message.*

Lab ở cuối bài đi đúng thứ tự này: collector down → gửi message → xem spool → collector lên → gửi lại. Queue không thay thế monitoring: nếu đĩa đầy, queue cũng mất. Hãy theo dõi dung lượng `/var/spool/rsyslog` và đặt giới hạn hợp lý.

<!-- TODO ảnh WSL: chụp `ls -lh /var/spool/rsyslog` khi collector down + terminal `nc -l 5514` nhận lại message → images/rsyslog-queue.png -->

### Rate limits and visibility

Cả `imuxsock`, `imtcp` và `imjournal` đều có rate limit. Khi vượt ngưỡng, rsyslog drop message và ghi cảnh báo kiểu `imuxsock begins to drop messages`. Với blue team, đây là lý do phải kiểm tra log trước khi kết luận "không có sự kiện".

Bật `impstats` (module thống kê nội bộ của rsyslog) để xem queue và số message bị bỏ:

```rsyslog
module(load="impstats" interval="60" severity="7")
```

Các chỉ số được phát ra dưới dạng syslog message (tag `rsyslogd-pstats`); đọc trong file log hoặc collector tùy cấu hình. Nếu queue luôn tăng, collector hoặc mạng đang có vấn đề.

> **Blue-team takeaway:** Một forwarder không có queue chỉ là "best effort": gửi được thì tốt, mất thì không biết. Nếu log không đến collector, bạn không biết cho đến khi kiểm tra — và lúc đó có thể đã quá muộn.

## Logrotate: Retention Without Losing Evidence

Log đã rời máy, nhưng rsyslog vẫn ghi bản text local. Nếu logrotate xoá quá sớm, evidence local biến mất — phần này nói về policy giữ bao nhiêu, xoá khi nào, và cách để daemon không ghi tiếp vào file đã rotate.

### How logrotate runs

- Config chính: `/etc/logrotate.conf`.
- Config của package: `/etc/logrotate.d/*`.
- **State file** (file ghi lần rotate gần nhất của từng log): Debian/Ubuntu `/var/lib/logrotate/status`; RHEL/CentOS `/var/lib/logrotate/logrotate.status`.
- Lịch chạy: trên nhiều distro systemd dùng `logrotate.timer` (lịch chạy tự động của systemd), không phải cron (bộ lập lịch truyền thống).

```console
$ systemctl list-timers | grep logrotate
$ systemctl status logrotate.timer
$ ls -l /var/lib/logrotate/status
```

`logrotate` thường chạy mỗi ngày. `maxsize` chỉ được kiểm tra khi logrotate chạy, nên file có thể vượt ngưỡng trong ngày; đừng dùng `maxsize` như một giới hạn cứng realtime.

### Anatomy of a stanza

Một **stanza** (khối cấu hình cho một hoặc nhiều file log, nằm trong `{ ... }`) thực tế trên Debian/Ubuntu thường trông như sau (rút gọn):

```text
/var/log/syslog
/var/log/auth.log
{
    weekly
    rotate 4
    maxsize 100M
    missingok
    notifempty
    compress
    delaycompress
    sharedscripts
    postrotate
        /usr/lib/rsyslog/rsyslog-rotate
    endscript
}
```

Các **directive** (dòng cấu hình bên trong stanza) quan trọng:

| Directive | Ý nghĩa | Ghi chú blue team |
| --- | --- | --- |
| `daily` / `weekly` / `monthly` | Tần suất rotate | Theo dõi cả thời gian lẫn dung lượng |
| `rotate N` | Giữ N bản cũ | `rotate 4` + weekly ≈ 4 tuần |
| `maxsize` | Rotate khi dung lượng vượt ngưỡng, dù chưa tới kỳ | Chỉ kiểm tra khi logrotate chạy |
| `size` | Rotate theo dung lượng và bỏ qua thời gian | Dễ gây rotate quá thường xuyên |
| `missingok` | Không lỗi nếu file không tồn tại | Hữu ích với file optional |
| `notifempty` | Không rotate file rỗng | Tránh tạo file rỗng vô ích |
| `compress` | Nén bản cũ | Tiết kiệm đĩa, vẫn đọc bằng `zgrep` |
| `delaycompress` | Nén bản vừa rotate ở lần sau | Giữ bản mới nhất dạng text |
| `create mode owner group` | Tạo file mới sau rotate | Phải khớp quyền của daemon |
| `copytruncate` | Copy rồi cắt file gốc về 0 byte | Có **race window** (khoảng có thể mất message) |
| `sharedscripts` | Chạy script một lần cho cả nhóm | Tránh mở lại file nhiều lần |
| `postrotate` | Script chạy sau rotate | Gửi tín hiệu để daemon mở lại file |
| `su user group` | Chạy dưới user/group | Dùng khi file/thư mục thuộc user khác |

Điểm quan trọng nhất: **daemon đang giữ file descriptor** — đối tượng đại diện cho file đang mở — trỏ tới **inode** (số định danh của file trên đĩa) của file cũ. Nếu không gửi **HUP** (tín hiệu SIGHUP bảo daemon đóng/mở lại file), rsyslog vẫn ghi tiếp vào inode đó; file mới do `create` tạo sẽ rỗng. `copytruncate` tránh được việc này nhưng có **race window** (khoảng có thể mất message). Đó là lý do stanza có `postrotate`.

Trên Debian/Ubuntu, script là `/usr/lib/rsyslog/rsyslog-rotate`. Trên RHEL/CentOS, stanza thường dùng:

```text
postrotate
    /usr/bin/systemctl kill -s HUP rsyslog.service >/dev/null 2>&1 || true
endscript
```

Kiểm tra file thật trên distro của bạn thay vì copy máy móc.

### create vs copytruncate

- **`create`**: logrotate đổi tên file cũ, tạo file mới với mode/owner chỉ định, rồi `postrotate` gửi HUP để daemon mở file mới. An toàn hơn, không mất dòng.
- **`copytruncate`**: copy nội dung file cũ sang file mới rồi truncate file gốc. Không cần HUP, nhưng có một **race window** giữa copy và truncate; message ghi trong khoảng đó có thể mất.

![So sánh create + HUP và copytruncate khi rotate log](images/logrotate-create.png)
*`create` + HUP đổi inode và buộc daemon reopen; `copytruncate` giữ nguyên inode và có race window giữa copy và truncate.*

Với rsyslog, ưu tiên `create` + HUP (hoặc để script `rsyslog-rotate` lo). Chỉ dùng `copytruncate` khi daemon không hỗ trợ reopen và bạn chấp nhận rủi ro.

### Test and troubleshoot

```console
$ sudo logrotate -d /etc/logrotate.d/rsyslog
$ sudo logrotate -d -v /etc/logrotate.d/rsyslog
$ sudo logrotate -f /etc/logrotate.d/rsyslog
$ ls -li /var/log/auth.log*
$ sudo lsof /var/log/auth.log
```

- `-d`: dry-run, in ra những gì sẽ làm, không thay đổi file.
- `-v`: in chi tiết (verbose).
- `-f`: force rotate ngay cả khi chưa tới kỳ; cẩn thận trên production.
- `ls -li`: kiểm tra inode trước/sau; file mới phải có inode khác.
- `lsof` (liệt kê file đang mở): xem daemon còn giữ file cũ không.

Lỗi thường gặp:

- `postrotate` fail âm thầm → file mới rỗng, log vẫn ghi vào file cũ.
- Sai owner/mode ở `create` → rsyslog không ghi được.
- Timer không chạy → log phình to; kiểm tra `systemctl status logrotate.timer`.
- State file cũ/không ghi được → logrotate bỏ qua file.
- `copytruncate` + traffic cao → mất dòng.

### Retention math

Trước khi chọn `rotate N`, tính dung lượng:

```text
dung lượng ≈ log mỗi ngày × số ngày giữ × hệ số nén
```

Ví dụ: 500MB/ngày, giữ 14 ngày, nén còn ~10% → khoảng 700MB cho bản nén, cộng file hiện tại. Nếu đĩa chỉ còn 1GB, policy này không an toàn.

Retention phải khớp yêu cầu điều tra. Nếu bạn cần điều tra sự cố 30 ngày trước, `rotate 4` + weekly chỉ giữ khoảng 28 ngày — không đủ; `rotate 7` + weekly giữ khoảng 49 ngày — đủ. Hãy tính theo ngày thực tế của distro, đừng chỉ nhìn con số `rotate`.

> **Blue-team takeaway:** `logrotate` là nơi evidence biến mất một cách hợp pháp. Hãy biết chính xác log được giữ bao lâu, và đảm bảo bản ở máy khác còn trước khi bản local bị xoá.

<!-- TODO ảnh WSL: chụp `logrotate -d` + `ls -li /var/log/lab.log*` trước/sau khi rotate → images/logrotate-inode.png -->

## Putting It Together: A Blue-Team Checklist

Ba mảnh đã rõ: journald giữ, rsyslog gửi, logrotate xoá. Giờ ghép lại thành checklist khi nhận server mới:

1. `journalctl --disk-usage` và `ls -ld /var/log/journal` — journal có persistent không?
2. `sudo journalctl --verify` — journal có hỏng/seal lỗi không?
3. `sudo journalctl -u systemd-journald | grep -i suppressed` — có drop vì rate limit không?
4. `sudo rsyslogd -N1` — config rsyslog có hợp lệ không?
5. `sudo ss -lntup | grep 514` (xem socket đang listen) — có ai đang listen không? Có đúng interface không?
6. Kiểm tra action forward có `queue.type="linkedList"` và `action.resumeRetryCount="-1"` chưa.
7. `systemctl list-timers | grep logrotate` — logrotate có chạy không?
8. `ls -li /var/log/auth.log*` — rotation có tạo file mới đúng không?
9. `timedatectl` / `chronyc tracking` — thời gian có đồng bộ không?
10. Gửi một message test bằng `logger` và xác nhận nó đến collector.

## Conclusion

Advanced Concepts không dạy thêm nhiều lệnh mới. Nó thay đổi cách nhìn: log không tự tồn tại, mà đi qua ba trạm **giữ – gửi – xoá**, và mỗi trạm đều có thể làm mất evidence.

Ba câu cần nhớ:

1. **Journald phải persistent, có retention hợp lý, và được verify.**
2. **Rsyslog phải forward bằng TCP/TLS, có disk queue, và được monitor.**
3. **Logrotate phải giữ đủ lâu, reopen file đúng cách, và không xoá trước khi collector nhận.**

Phần tiếp theo của series sẽ đi vào **auditd** — một subsystem riêng, khá đồ sộ, hứa hẹn ở phần 1 — và sau đó là cách đưa log vào SIEM, parse và viết detection. Nếu bạn mới học blue team, hãy làm lab trên WSL trước khi áp dụng lên server thật.

## References

- [Linux Logging Guide: Advanced Concepts — CrowdStrike](https://www.crowdstrike.com/en-us/guides/linux-logging/advanced-concepts/)
- [rsyslog documentation](https://docs.rsyslog.com/)
- [imjournal module](https://docs.rsyslog.com/doc/configuration/modules/imjournal.html)
- [omfwd module](https://docs.rsyslog.com/doc/configuration/modules/omfwd.html)
- [rsyslog queues](https://docs.rsyslog.com/doc/concepts/queues.html)
- [journald.conf manual](https://www.freedesktop.org/software/systemd/man/latest/journald.conf.html)
- [journalctl manual](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
- [logrotate(8) manual](https://man7.org/linux/man-pages/man8/logrotate.8.html)
- [logrotate source](https://github.com/logrotate/logrotate)
