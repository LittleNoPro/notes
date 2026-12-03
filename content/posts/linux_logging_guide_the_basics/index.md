---
title: "Linux Logging Guide: The Basics"
date: 2026-11-30T15:00:00+07:00
draft: false
description: "Phần đầu của series Linux Logging: logging framework, vị trí các file log trong /var/log, syslog facility/severity, rsyslog và các lệnh đọc log cơ bản."
tags: ["logging", "forensics", "incident-response"]
categories: ["Linux"]
---

> **Linux** là một hệ điều hành mã nguồn mở được build trên nền tảng **Unix-like kernel**. Nó được sử dụng trong rất nhiều thiết bị như server, IoT, PC, Laptop, .... Bạn có thể thấy quen thuộc với các distro phổ biến của Linux như **Ubuntu, CentOS** và **Red Hat Enterprise Linux (RHEL)**. Các distro này được xây dựng với base giống nhau nên chúng chia sẻ **cùng một mô hình logging** (syslog, journald), dù implementation cụ thể có thể khác nhau.
>
> **Logging framework** của Linux bao gồm tập hợp các *directories, files, services và commands* mà administrator có thể sử dụng. Với cương vị là một quản trị viên Linux, việc biết vị trí của các file logs, commands, và configuration rất quan trọng cho việc điều tra và phản ứng các vấn đề xảy ra trong hệ thống và các dịch vụ mà ta quản lý.
>
> Bài viết này là phần đầu của một series về **Linux Logging**. Mình sẽ bắt đầu với những khái niệm cơ bản: logging framework của Linux, vị trí các file log, và sự khác biệt giữa các loại log (daemon, protocol, ...), cùng các lệnh đọc log cơ bản.

## Common Linux Logs and Their Locations

Theo pattern chung của Linux, các file log được lưu trữ trong thư mục `/var/log`, với file và thư mục riêng cho từng service hoặc từng luồng message (`stream of log messages`) của hệ thống. Một số file log phổ biến như sau:

- `/var/log/syslog` (Debian/Ubuntu) hoặc `/var/log/messages` (RHEL/CentOS): đây là luồng log tổng hợp của hệ thống. Hầu hết message đều đi qua đây, trừ những facility đã được định tuyến riêng (ví dụ `auth` và `authpriv` trên Debian/Ubuntu).
- `/var/log/auth.log` (Debian/Ubuntu) hoặc `/var/log/secure` (RHEL/CentOS): toàn bộ sự kiện xác thực — login thành công/thất bại, `sshd`, `sudo`, `su`, PAM. Đây là file quan trọng nhất khi điều tra truy cập trái phép.
- `/var/log/kern.log` (Debian/Ubuntu): kernel message do rsyslog nhận từ kernel rồi ghi ra file. Trên RHEL/CentOS, kernel log thường nằm trong `/var/log/messages`, `journalctl -k` hoặc `dmesg`.
- `/var/log/cron` (RHEL/CentOS): message mỗi lần cron chạy job. Trên Debian/Ubuntu, cron mặc định ghi vào `syslog`; muốn tách riêng thì bật rule `cron.*` để ghi ra `/var/log/cron.log`.
- `/var/log/boot.log`: message trong quá trình boot trên một số distro; nếu không có file này, xem `journalctl -b`.
- `/var/log/daemon.log` (Debian/Ubuntu, nếu bật rule `daemon.*`): message thuộc facility `daemon`.
- `/var/log/mail.log` (Debian/Ubuntu) hoặc `/var/log/maillog` (RHEL): log của mail subsystem như Postfix, Sendmail, Dovecot.
- `/var/log/dpkg.log`, `/var/log/apt/history.log` (Debian/Ubuntu) hoặc `/var/log/dnf.rpm.log` (RHEL 8+), `/var/log/yum.log` (bản cũ hơn): lịch sử cài, gỡ và update package. Khi điều tra persistence, đây là chỗ để trả lời "package này được cài lúc nào, bởi ai".
- `/var/log/audit/audit.log`: audit record do kernel sinh ra và `auditd` ghi lại. Mình sẽ dành một phần riêng cho auditd ở bài sau vì nó khá đồ sộ.
- `/var/log/wtmp`, `/var/log/btmp`, `/var/log/lastlog`: các file **binary**, không đọc bằng `cat`. Dùng `last`/`lastb` cho wtmp/btmp, `lastlog` cho lastlog; `utmpdump` để xem record thô của wtmp/btmp.
- `/var/log/journal/`: journal binary của systemd (nếu bật lưu persistent). Đọc bằng `journalctl`, không phải bằng text editor.

Ngoài các file trên, service-specific log thường nằm trong thư mục con riêng, ví dụ:

- `/var/log/apache2/` (Debian/Ubuntu) hoặc `/var/log/httpd/` (RHEL): `access.log`, `error.log` và các log theo virtual host.
- `/var/log/nginx/`: `access.log`, `error.log`.
- `/var/log/mysql/`, `/var/log/postgresql/`: log của database.
- `/var/log/samba/`, `/var/log/redis/`... tùy service được cài.

Tên file có thể khác nhau giữa các distro: Debian/Ubuntu dùng `auth.log`, `syslog`, `mail.log`; RHEL/CentOS dùng `secure`, `messages`, `maillog` — các bullet trên đã ghi cả hai trường hợp. Cấu trúc thư mục và cơ chế logging thì giống nhau.

## Types of Linux Logs

Cùng là "log" nhưng chúng được sinh ra, lưu trữ và đọc theo những cơ chế rất khác nhau. Phân biệt được các loại này sẽ quyết định đúng công cụ cần dùng:

| Loại log | Nơi lưu | Định dạng | Công cụ đọc |
| --- | --- | --- | --- |
| Syslog file | `/var/log/syslog`, `/var/log/messages`, ... | text (RFC 3164/5424) | `cat`, `tail`, `grep`, `less` |
| Systemd journal | `/var/log/journal/`, `/run/log/journal/` | binary | `journalctl` |
| Kernel ring buffer | RAM | text | `dmesg`, `journalctl -k` |
| Audit log | `/var/log/audit/audit.log` | text record | `ausearch`, `aureport` |
| Login accounting | `wtmp`, `btmp`, `lastlog` | binary struct | `last`, `lastb`, `lastlog`, `utmpdump` |
| Application log | `/var/log/<service>/` | text hoặc JSON | `cat`, `tail`, `jq` |

Trên một máy systemd, luồng log cơ bản đi như sau:

![Luồng log trên một máy systemd: service ghi vào /dev/log, journald thu thập và lưu journal, rsyslog đọc lại và ghi ra file text](images/linux-log-flow.png)
*Luồng log trên một máy systemd: journald và rsyslog cùng tham gia, sau đó rsyslog mới ghi ra các file text trong /var/log.*

Kernel cũng đẩy message vào journald qua `/dev/kmsg`; ring buffer của kernel đọc trực tiếp bằng `dmesg`.

> **Lưu ý:** Container (Docker, Kubernetes) thường không ghi log vào `/var/log` của host. Ứng dụng trong container ghi ra `stdout`/`stderr`, Docker giữ log ở `/var/lib/docker/containers/<id>/<id>-json.log`, còn Kubernetes đọc qua `kubectl logs`. Nếu điều tra một container, đừng chỉ `ls /var/log` rồi kết luận là không có log.

## Permissions and Log Lifecycle

Log chứa thông tin nhạy cảm (username, IP, command, đôi khi cả token), nên hầu hết file trong `/var/log` bị giới hạn quyền. Trên Debian/Ubuntu, rsyslog drop quyền xuống user `syslog`, nên file thường thuộc `syslog:adm` với mode `640` — user trong group `adm` đọc được. Trên RHEL/CentOS, nhiều file như `/var/log/secure` để `600 root:root`, nên gần như chỉ root đọc được. Muốn xem log mà không phải root, ta thêm user vào group phù hợp (ví dụ `adm`) hoặc dùng `sudo`.

```console
$ ls -l /var/log/syslog /var/log/auth.log /var/log/wtmp
-rw-r----- 1 syslog adm    842133 Dec  2 15:41 /var/log/syslog
-rw-r----- 1 syslog adm     23117 Dec  2 15:40 /var/log/auth.log
-rw-rw-r-- 1 root utmp   297216 Dec  2 15:12 /var/log/wtmp
```

Một điểm dễ bỏ sót: log không nằm mãi trong một file duy nhất. `logrotate` định kỳ đổi tên file cũ, nén lại và xoá bớt theo retention. Vì vậy ta sẽ thấy các file `syslog.1`, `syslog.2.gz`, `auth.log.4.gz`... Các file nén vẫn đọc được bằng `zgrep`, `zcat` hoặc `zless`, và đây thường là nơi chứa bằng chứng của những ngày trước — rất quan trọng khi dựng timeline.

Kiểm tra cấu hình rotation bằng `logrotate -d /etc/logrotate.conf`: đây là chế độ dry-run, in ra những gì sẽ làm mà không thay đổi file.

> **Lưu ý:** Nếu một file log "đột nhiên" trống hoặc thiếu hẳn giai đoạn cần xem, đừng vội kết luận là không có sự kiện. Có thể log đã bị rotate, bị service ghi đè, bị giới hạn dung lượng, hoặc tệ hơn là bị xoá có chủ đích. Kiểm tra `logrotate` config và dung lượng file trước khi kết luận.

## Introduction to Syslog

**Syslog** là một giao thức logging dạng client-server: service hoặc application gửi message tới một syslog daemon, daemon này quyết định ghi message đi đâu, có forward sang máy khác hay không. Nhờ có một format chung, log từ nhiều nguồn khác nhau có thể được thu thập, lọc và xử lý bởi cùng một hệ thống.

Luồng cơ bản: application gọi hàm `syslog(3)` → message được ghi vào socket `/dev/log` (trên systemd là `/run/systemd/journal/dev-log`) → daemon đọc socket, parse facility/severity rồi thực hiện action tương ứng.

### Standardized message format

Syslog có hai format phổ biến:

- **RFC 3164** (BSD syslog): format cũ, vẫn gặp rất nhiều trong `/var/log`.

```text
<PRI>TIMESTAMP HOSTNAME TAG[PID]: CONTENT
<86>Dec  2 15:41:07 web01 sshd[2411]: Failed password for invalid user admin from 203.0.113.7 port 55221 ssh2
```

- **RFC 5424**: format mới, có version, timestamp đầy đủ (có năm và timezone), structured data.

```text
<PRI>VERSION TIMESTAMP HOSTNAME APP-NAME PROCID MSGID STRUCTURED-DATA MSG
<86>1 2026-12-02T15:41:07.123+07:00 web01 sshd 2411 ID47 - Failed password for invalid user admin from 203.0.113.7 port 55221 ssh2
```

Trong ví dụ RFC 3164 ở trên, mỗi message gồm năm phần:

![Cấu trúc một message syslog theo RFC 3164, gồm PRI, TIMESTAMP, HOSTNAME, TAG[PID] và CONTENT](images/syslog-message-format.png)
*Các thành phần của một message RFC 3164; PRI được tính từ facility và severity.*

Việc timestamp của RFC 3164 không có năm là một cái bẫy kinh điển khi dựng timeline: phải xác định năm từ `logrotate`, thời gian file, hoặc các log lân cận.

### Facilities and Severities

Mỗi message syslog mang hai thông tin phân loại:

- **Facility**: message đến từ phần nào của hệ thống.
- **Severity**: mức độ nghiêm trọng.

Hai giá trị này được mã hoá vào `PRI` theo công thức:

```text
PRI = facility × 8 + severity
```

Bảng facility (0–23):

| Code | Facility | Ý nghĩa |
| --- | --- | --- |
| 0 | `kern` | Kernel |
| 1 | `user` | Message mức user |
| 2 | `mail` | Mail system |
| 3 | `daemon` | System daemon |
| 4 | `auth` | Security/authorization |
| 5 | `syslog` | Message nội bộ của syslogd |
| 6 | `lpr` | Line printer |
| 7 | `news` | Network news |
| 8 | `uucp` | UUCP |
| 9 | `cron` | Clock daemon (cron) |
| 10 | `authpriv` | Security/authentication (private) |
| 11 | `ftp` | FTP daemon |
| 12 | `ntp` | NTP subsystem |
| 13 | log audit | Log audit |
| 14 | log alert | Log alert |
| 15 | clock daemon | Clock daemon |
| 16–23 | `local0`–`local7` | Facility dành cho mục đích riêng |

> Tên của facility 12–15 theo RFC 5424. Trong rsyslog, `ftp` (11), `ntp` (12), `console` (14) dùng được làm keyword; riêng 13 (`log audit`) và 15 (`clock daemon`) không có keyword tương ứng trong selector. Lưu ý `security` là alias của `auth` (facility 4), không phải facility 13. Các facility này ít dùng; phổ biến nhất vẫn là `auth`, `authpriv`, `daemon`, `kern`, `cron` và `local0`–`local7`.

Bảng severity (0–7):

| Code | Severity | Ý nghĩa |
| --- | --- | --- |
| 0 | `emerg` | Hệ thống không dùng được |
| 1 | `alert` | Cần xử lý ngay |
| 2 | `crit` | Tình trạng nghiêm trọng |
| 3 | `err` | Lỗi |
| 4 | `warning` | Cảnh báo |
| 5 | `notice` | Bình thường nhưng đáng chú ý |
| 6 | `info` | Thông tin |
| 7 | `debug` | Debug |

Ví dụ: message `authpriv.info` có facility `10`, severity `6` → `PRI = 10 × 8 + 6 = 86`, nên dòng log bắt đầu bằng `<86>`. Tương tự, `local0.debug` cho ra `PRI = 16 × 8 + 7 = 135`.

Hiểu facility và severity giúp ta lọc log chính xác thay vì `grep` toàn bộ file: rsyslog dùng selector `facility.severity`, còn `journalctl` dùng `-p` và các field như `SYSLOG_FACILITY`.

### Syslog Protocol Implementations

Syslog chỉ là protocol; phần chạy thực tế là các daemon khác nhau:

| Implementation | Ghi chú |
| --- | --- |
| `syslogd` | Bản gốc, đơn giản; còn gặp trên hệ thống nhúng, busybox |
| `rsyslog` | Mặc định trên RHEL/CentOS, Ubuntu, Debian; hiệu năng cao, module hoá |
| `syslog-ng` | Cấu hình mạnh, phổ biến trong hạ tầng lớn |
| `systemd-journald` | Collector của systemd; nhận message qua socket và có thể forward sang syslog. Muốn gửi log qua mạng phải dùng thêm journal-upload/gateway |

Các implementation này tương thích ở mức protocol, nên có thể thay thế nhau mà không phải sửa application — miễn là application vẫn ghi vào `/dev/log` hoặc gửi qua mạng đúng port.

Về port: syslog truyền thống dùng **UDP 514** (RFC 3164), một số hệ thống dùng TCP 514, và syslog qua TLS dùng **TCP 6514** (RFC 5425). Khi cấu hình forward log, cần thống nhất port và protocol giữa hai đầu, nếu không message sẽ mất mà không có lỗi rõ ràng.

## The Rsyslog Daemon

**Rsyslog** ("rocket-fast syslog") là implementation phổ biến nhất trên server Linux hiện nay. Nó chạy như một service, lắng nghe message từ socket nội bộ và từ mạng, sau đó route message tới các **action** dựa trên **selector**.

Trên systemd, journald là collector chính; rsyslog đọc lại journal qua module `imjournal` hoặc nhận message qua socket rồi ghi ra file text — vì vậy cùng một sự kiện có thể xuất hiện ở cả `journalctl` lẫn `/var/log/syslog`.

Cấu hình chính nằm ở `/etc/rsyslog.conf`; các rule bổ sung đặt trong `/etc/rsyslog.d/*.conf`. Trên Debian/Ubuntu, các rule mặc định nằm trong `/etc/rsyslog.d/50-default.conf` (rút gọn):

```rsyslog
# /etc/rsyslog.d/50-default.conf — Debian/Ubuntu
auth,authpriv.*                 /var/log/auth.log
*.*;auth,authpriv.none          -/var/log/syslog
kern.*                          -/var/log/kern.log
mail.*                          -/var/log/mail.log
```

Trên Debian/Ubuntu, rule `cron.*` mặc định bị comment nên cron ghi vào `syslog`; muốn tách ra `cron.log` thì bỏ comment rule đó.

Trên RHEL/CentOS:

```rsyslog
# /etc/rsyslog.conf — RHEL/CentOS
*.info;mail.none;authpriv.none;cron.none   /var/log/messages
authpriv.*                                 /var/log/secure
mail.*                                     -/var/log/maillog
cron.*                                     /var/log/cron
```

Cú pháp của một dòng là:

```text
<facility>.<severity>    <action>
```

Một số quy tắc cần nhớ:

- `*` nghĩa là "mọi facility" hoặc "mọi severity", tùy vị trí.
- `severity` ở đây là **mức tối thiểu**: `mail.notice` ghi cả `notice`, `warning`, `err`, `crit`, `alert`, `emerg`, nhưng không ghi `info` và `debug`.
- `=` buộc đúng mức: `*.=debug` chỉ ghi message debug.
- `none` loại trừ facility: trong `*.*;auth,authpriv.none`, hai facility `auth` và `authpriv` bị loại khỏi selector đứng trước.
- Nhiều selector có thể ghép bằng dấu `;`.
- `-/path` (có dấu trừ) là ghi **async**, giúp giảm I/O nhưng có thể mất message nếu daemon hoặc máy crash đúng lúc.

Action không chỉ là ghi file:

| Action | Ý nghĩa |
| --- | --- |
| `/var/log/file` | Ghi ra file (đồng bộ) |
| `-/var/log/file` | Ghi ra file (async) |
| `@host` | Forward qua UDP |
| `@@host:port` | Forward qua TCP |
| `user`, `*` | Ghi vào terminal của user / mọi user đang đăng nhập |
| `~` hoặc `stop` | Bỏ message, không ghi tiếp |

![Selector trong rsyslog quyết định message được ghi ra file, forward sang host khác hay bị bỏ](images/rsyslog-routing.png)
*Mỗi selector khớp facility và severity rồi thực hiện action; các rule được xử lý theo thứ tự, và chỉ `stop` mới dừng xử lý.*

Cú pháp hiện đại (RainerScript) thay selector bằng `if` và `action()`:

```rainerscript
if $programname == 'sshd' then {
    action(type="omfile" file="/var/log/ssh.log")
    stop
}

action(type="omfwd" target="10.0.0.5" port="514" protocol="tcp")
```

Trước khi restart, luôn kiểm tra cú pháp cấu hình:

```console
$ sudo rsyslogd -N1
rsyslogd: version 8.2312.0, config validation run (level 1)
rsyslogd: End of config validation run. Bye.
$ sudo systemctl restart rsyslog
```

Sau đó tạo thử một message để chắc chắn pipeline hoạt động:

```console
$ logger -p local0.info -t demo "hello from logger"
$ sudo grep demo /var/log/syslog | tail -n 1
Dec  2 16:05:12 web01 demo: hello from logger
```

**Rate limiting.** `imuxsock` có thể rate-limit số message trong một khoảng thời gian (tùy cấu hình hoặc distro). Nếu giới hạn này đang bật và có brute-force SSH hoặc một service log lỗi liên tục, rsyslog có thể drop bớt message và chỉ ghi một dòng cảnh báo kiểu "imuxsock begins to drop messages"; cách tinh chỉnh giới hạn này sẽ có ở phần sau.

> **Lưu ý:** Hai nguồn có thể lệch nhau: nếu tắt rsyslog, `/var/log/syslog` sẽ ngừng cập nhật nhưng `journalctl` vẫn còn log; ngược lại, nếu journald bị giới hạn dung lượng hoặc không persistent, log cũ có thể mất dù file text vẫn còn. Khi điều tra, nên đối chiếu cả hai nguồn.

## Basic Commands for Linux Logging

Phần lớn thời gian làm việc với log là đọc, lọc và đối chiếu. Bộ lệnh dưới đây là đủ cho hầu hết tình huống:

| Lệnh | Mục đích |
| --- | --- |
| `cat`, `more`, `less` | Xem nội dung file |
| `tail`, `tail -f`, `tail -F` | Xem cuối file, theo dõi realtime |
| `head` | Xem đầu file |
| `grep`, `zgrep` | Tìm pattern, kể cả trong file nén |
| `journalctl` | Đọc và lọc systemd journal |
| `last`, `lastb`, `lastlog` | Đọc login record |
| `utmpdump` | Xem nội dung binary wtmp/btmp |
| `dmesg -T` | Đọc kernel ring buffer |
| `logger` | Tạo message test |
| `logrotate -d` | Kiểm tra cấu hình rotation |
| `ausearch`, `aureport` | Truy vấn audit log (bài sau) |

### Reading and Following Log Files

```console
$ sudo tail -n 3 /var/log/auth.log
Dec  2 15:41:07 web01 sshd[2411]: Failed password for invalid user admin from 203.0.113.7 port 55221 ssh2
Dec  2 15:41:09 web01 sshd[2411]: Connection closed by invalid user admin 203.0.113.7 port 55221 [preauth]
Dec  2 15:42:01 web01 sudo:   alice : TTY=pts/0 ; PWD=/home/alice ; USER=root ; COMMAND=/usr/bin/apt update
```

`tail -f` bám theo file đang được ghi; `tail -F` an toàn hơn khi file bị rotate vì nó tự mở lại file mới. Với file nén:

```console
$ zgrep -c "Failed password" /var/log/auth.log.2.gz
47
$ zcat /var/log/auth.log.4.gz | tail -n 2
```

### Searching and Statistics

Đếm số lần đăng nhập thất bại và xem IP nào thử nhiều nhất:

```console
$ sudo grep -c "Failed password" /var/log/auth.log
184
$ sudo grep "Failed password" /var/log/auth.log \
      | awk '{print $(NF-3)}' \
      | sort | uniq -c | sort -rn | head -n 3
     97 203.0.113.7
     54 198.51.100.23
     33 192.0.2.44
```

> **Lưu ý:** Log format có thể khác nhau giữa các distro và version, nên `awk` theo vị trí field chỉ nên dùng để thống kê nhanh. Khi cần độ chính xác cao (điều tra, báo cáo), hãy dùng parser chuyên dụng hoặc kiểm tra lại bằng mắt vài dòng mẫu.

### Systemd Journal

`journalctl` mạnh hơn `grep` vì nó hiểu cấu trúc của journal:

```console
# Lỗi từ lần boot hiện tại
$ journalctl -b -p err --no-pager

# Log của một service trong khoảng thời gian
$ journalctl -u ssh --since "today" --until "1 hour ago"

# Theo dõi realtime
$ journalctl -f -u nginx

# Xem một bản ghi đầy đủ dưới dạng JSON
$ journalctl -o json-pretty -n 1

# Dung lượng journal đang dùng và dọn bớt
$ journalctl --disk-usage
Archived and active journals take up 312.0M in the file system.
$ sudo journalctl --vacuum-time=7d
```

Một số filter hay dùng:

| Filter | Ý nghĩa |
| --- | --- |
| `-b`, `-b -1` | Boot hiện tại, boot trước |
| `-p err` | Severity `err` trở lên |
| `-u <unit>` | Theo service/systemd unit |
| `--since`, `--until` | Giới hạn thời gian |
| `-k` | Chỉ message của kernel |
| `-o json-pretty` | Xuất JSON đầy đủ field |
| `_PID=`, `_UID=`, `_COMM=` | Lọc theo field của journal |

### Login Records and Kernel

```console
$ last -n 5
alice    pts/0        203.0.113.7      Tue Dec  2 15:12   still logged in
reboot   system boot  6.8.0-45-generic Tue Dec  2 14:58   still running

$ sudo lastb -n 5
admin    ssh:notty    203.0.113.7      Tue Dec  2 15:41 - 15:41  (00:00)

$ lastlog
Username         Port     From             Latest
root                                       **Never logged in**
alice            pts/0    203.0.113.7      Tue Dec  2 15:12:44 +0700 2026
```

`utmpdump` in từng record dưới dạng text, hữu ích khi cần đối chiếu thay vì đọc qua `last`.

```console
$ sudo dmesg -T | tail -n 5
[Tue Dec  2 15:12:40 2026] usb 1-1: new high-speed USB device number 2 using xhci_hcd
[Tue Dec  2 15:13:02 2026] Bluetooth: hci0: Firmware loaded
```

## Conclusion

Linux logging framework có thể tóm gọn trong ba tầng:

1. **Collector**: service ghi message vào `/dev/log`; `systemd-journald` và/hoặc `rsyslog` thu thập.
2. **Storage**: journal binary (`/var/log/journal`) và các file text (`/var/log/*.log`), cộng với audit log và login record.
3. **Lifecycle**: `logrotate` và cấu hình journal quyết định log được giữ bao lâu, nén thế nào, xoá khi nào.

Khi nhận một server lạ cần điều tra, thứ tự kiểm tra nhanh:

```console
$ ls -l /var/log
$ systemctl status systemd-journald rsyslog --no-pager
$ journalctl --disk-usage
$ grep -v '^#' /etc/rsyslog.conf /etc/rsyslog.d/*.conf | grep -v '^$'
```

Phần tiếp theo của series sẽ đi sâu hơn vào **Advanced Concepts**: cấu hình rsyslog nâng cao (template, queue, rate limiting, forward qua TLS), cách journald lưu và chuyển tiếp log, và những điểm cần kiểm tra để đảm bảo log không bị mất trước khi đến nơi lưu trữ.

## References

- [Linux Logging Guide: The Basics — CrowdStrike](https://www.crowdstrike.com/en-us/guides/linux-logging/)
- [RFC 5424 — The Syslog Protocol](https://www.rfc-editor.org/info/rfc5424/)
- [RFC 3164 — The BSD Syslog Protocol](https://www.rfc-editor.org/info/rfc3164/)
- [rsyslog documentation](https://docs.rsyslog.com/)
- [journalctl manual](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
- [Linux Audit Framework 101 — Linux Audit](https://linux-audit.com/linux-audit-framework/linux-audit-framework-101-basic-rules-for-configuration/)