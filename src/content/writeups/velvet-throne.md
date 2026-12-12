---
title: VelvetThrone
date: 2026-12-09
summary: An MFA push-bombing campaign gives an attacker access to an executive's account at a financial firm. A Go implant installed as a Windows service talks to its C2 over RC4, dumps LSASS to reach a SharePoint service account, stages a 7z archive of portfolio data and uploads it to a look-alike cloud domain.
platform: HackTheBox
category: Incident Response / Log Analysis
image: /uploads/velvet-throne-logo.png
featured: false
skills:
  - "Windows forensics: Sysmon analysis"
  - "Windows forensics: Windows Event Log analysis"
  - "Log analysis: Authentication and identity log analysis"
  - "Log analysis: Proxy and DNS log analysis"
  - "Malware analysis: Command and control (C2) analysis"
  - "Incident response: Account takeover and MFA abuse"
  - "Incident response: Credential access and dumping"
  - "Incident response: Persistence analysis"
  - "Incident response: Data exfiltration investigation"
  - "Investigation and reporting: Initial access and root cause analysis"
  - "Investigation and reporting: MITRE ATT&CK mapping"
tools:
  - VS Code
  - grep / awk
  - strings output
  - CyberChef
mitre:
  - T1621
  - T1078
  - T1543.003
  - T1003.001
  - T1071.001
  - T1071.004
  - T1560.001
  - T1048
tags:
  - Digital forensics
  - Sherlock
draft: false
---

**Victim:** Axiom Financial Partners (`AXIOMFP`), workstation `EXEC-WKSTN-01`

## Scenario

The evidence is a set of exported JSON and text logs: Okta, Azure AD sign-in, Windows Security and Sysmon events, a proxy access log and a DNS resolver log. There is also a `strings` dump of the implant (`proxyhealth_strings.json`), a captured C2 session (`c2_session_capture.bin`) and a 2023 penetration test report (`pentest_report_2023.json`). The sources do not share one clock, so I answer each task from its own log and do not try to order events across them.

***

## Tasks

### Task 1: The compromised account

> What is the username of the account compromised via MFA push bombing?

Push bombing means flooding a user with MFA prompts until they approve one. In the Okta log, `credentialProvider` shows `OKTA_PUSH` for these sign-ins, so I searched for that value.

![OKTA_PUSH in authenticationContext](/uploads/velvet-throne-01.png)

The search returns many hits. The one I opened is a `user.authentication.sso` event for Kyle Morrison, and the client address is in New York, outside the company network.

![Okta SSO event for Kyle Morrison](/uploads/velvet-throne-02.png)

**Answer:** `kyle.morrison`

### Task 2: The attacker's IP

> What is the attacker's source IP address used for the initial MFA bombing and subsequent VPN login?

The same Okta event gives the client IP, `45.33.32.156`. I also searched `kyle` in `azure_ad_signin_log.json`. The sign-in there is flagged `atRisk` with `unfamiliarFeatures` and `anonymizedIPAddress`, and the log notes "Sign-in from IP address associated with anonymizing proxy".

![Risky Azure AD sign-in for kyle](/uploads/velvet-throne-03.png)

**Answer:** `45.33.32.156`

### Task 3: The backdoor filename

> What is the filename of the backdoor/implant dropped on the compromised workstation?

After the sign-in, Kyle's account is used from `10.10.20.15` (here, a logon to `WKSTN-10`).

![kyle.morrison logon from 10.10.20.15](/uploads/velvet-throne-04.png)

On `EXEC-WKSTN-01`, event 4688 shows `ProxyHealth.exe` starting with a `--config=...config.enc` argument. The process name looks like a system component, but the parent command line gives it away: it was installed from an MSI in Kyle's Temp folder, silently.

![Process creation for ProxyHealth.exe](/uploads/velvet-throne-05.png)

```text
msiexec.exe /i C:\Users\kyle.morrison\AppData\Local\Temp\ProxyHealthSetup.msi /quiet
```

**Answer:** `ProxyHealth.exe`

### Task 4: The C2 encryption algorithm

> What symmetric encryption algorithm does the malware use for C2 communications?

In the `strings` output, "rc4" shows up several times, including the Go package `golang.org/x/crypto/rc4`. The same file also contains `User-Agent: AzureHealthMonitor/1.3`, so the implant imitates a cloud health agent. `crypto/sha1` is in there too, which becomes useful in Task 12.

![RC4 strings in the implant](/uploads/velvet-throne-06.png)

**Answer:** `RC4`

### Task 5: The C2 domain

> What is the full C2 domain the implant beacons to?

In `proxy_access_log.txt`, `10.10.20.15` makes a `CONNECT` to a domain that imitates an Azure service.

![CONNECT to the C2 domain in the proxy log](/uploads/velvet-throne-07.png)

**Answer:** `proxy-health-api.azurecloud-monitor.com`

### Task 6: Persistence technique

> Which persistence technique was used to ensure the implant remained active on the system? (MITRE ATT&CK technique ID)

Event 4697 on `EXEC-WKSTN-01` records a new service, `ProxyHealthSvc`. It runs as `LocalSystem`, starts automatically (`ServiceStartType` 2) and points at `ProxyHealth.exe --service`.

![Service installed as ProxyHealthSvc](/uploads/velvet-throne-08.png)

**Answer:** `T1543.003` (Create or Modify System Process: Windows Service)

### Task 7: The LSASS dumping tool

> Which legitimate Microsoft tool did the attacker abuse to dump the LSASS process memory for credential theft?

Event 4688 shows `procdump.exe -ma lsass.exe C:\Windows\Temp\lsass.dmp` run by `kyle.morrison` at high integrity. Its parent process is `ProxyHealth.exe`, so the implant itself launched the dump.

![ProcDump dumping lsass.exe](/uploads/velvet-throne-09.png)

**Answer:** `ProcDump`

### Task 8: The harvested service account

> What service account credentials were harvested from the LSASS memory dump? (username only)

I followed what `10.10.20.15` did next. Event 4776 on `DC01` shows the domain controller validating NTLM credentials for `svc_sharepoint_farm`, requested from `EXEC-WKSTN-01` at `10.10.20.15`, and the status is `0x0` (success). A service account that Kyle's workstation has no reason to use is a clear sign of reused stolen credentials.

![NTLM validation for svc_sharepoint_farm](/uploads/velvet-throne-10.png)

**Answer:** `svc_sharepoint_farm`

### Task 9: The compromised machine

> What is the NetBIOS hostname of the initially compromised machine?

It is the `Workstation` field of the 4776 event above, and the `Computer` field of the install, service and ProcDump events.

**Answer:** `EXEC-WKSTN-01`

### Task 10: The C: volume serial number

> What is the volume serial number of the C: drive on the compromised machine, as used in the RC4 key derivation?

I searched the Sysmon events for "serial". `ProxyHealth.exe` spawned `wmic logicaldisk get volumeserialnumber,deviceid` as `AXIOMFP\kyle.morrison`, and the output lists both drives.

![wmic volume serial query](/uploads/velvet-throne-11.png)

| Drive | Volume serial |
| --- | --- |
| C: | `4B7A2C9E` |
| D: | `A81F30C2` |

**Answer:** `4B7A2C9E`

### Task 11: The pivot target

> What internal IP address did the attacker pivot to after obtaining the SharePoint service account credentials?

Tracing `svc_sharepoint_farm` leads to a 4624 logon on `WKSTN-55` with the address `10.10.20.30`. The same address shows up again in Task 14.

![svc_sharepoint_farm logon on WKSTN-55](/uploads/velvet-throne-12.png)

**Answer:** `10.10.20.30`

### Task 12: The C2 command

> Decrypt the captured C2 beacon (`c2_session_capture.bin`) using the derived RC4 key. What command was issued to the implant?

`pentest_report_2023.json` holds a critical finding from an authorised red team exercise against the same company in August 2023. Its implant used "RC4 with SHA1 key derivation (hostname + volume serial)". That is not evidence about this incident, but it tells me how to build the key.

![Red team finding about RC4 key derivation](/uploads/velvet-throne-13.png)

The hostname and volume serial come from Tasks 9 and 10. I tried a few ways of joining them in CyberChef, and an underscore as separator worked. The key is the SHA1 of `EXEC-WKSTN-01_4B7A2C9E`:

![SHA1 of the hostname and serial](/uploads/velvet-throne-14.png)

```text
345efe33e0c678491618618ff374c2c6f5411a8b
```

The capture starts with an 8-byte header (it begins with `C2SESS`). I dropped those bytes, then ran RC4 with the key entered as hex.

![RC4 decryption of the C2 capture](/uploads/velvet-throne-15.png)

```json
{"session":"2a4f1b9c","cmd":"COMPRESS_AND_STAGE","target":"axiom_q1_portfolio.7z","bytes":24999591936,"status":200}
```

**Answer:** `COMPRESS_AND_STAGE`

### Task 13: The staging archive

> What is the filename of the archive created to stage the exfiltrated data?

It is the `target` field of the decrypted command.

**Answer:** `axiom_q1_portfolio.7z`

### Task 14: The exfiltration endpoint

> What is the full domain name the attacker used as the exfiltration endpoint to upload the staged archive?

I searched the proxy log for the archive name. The log has a `PUT` from `10.10.20.30` that stands out because of its size, 536,870,912 bytes (512 MiB). The file name ends in `.7z.0005`, so the archive was split and sent in parts.

![Large PUT of the archive to the exfiltration domain](/uploads/velvet-throne-16.png)

**Answer:** `blob-sync-backup.s3-azure-cdn.com`

### Task 15: The covert DNS message

> Decode the covert message hidden in DNS subdomain queries found in the DNS resolver log. What is the full decoded string?

The implant's strings contain `covert_dns_xor_key=0x17`.

![covert_dns_xor_key in the implant strings](/uploads/velvet-throne-18.png)

In the DNS log, the C2 domain has queries of the form `<8 hex characters>.t.proxy-health-api.azurecloud-monitor.com` from `10.10.20.15`. All of them resolve to `193.42.33.114` with a TTL of 60 seconds. This is DNS tunnelling.

![Tunnelled queries in the DNS log](/uploads/velvet-throne-19.png)

I pulled out the first label of every matching query:

```bash
cat dns_resolver_log.json | grep "\.t\." | awk -F'"' '{print $4}' | awk -F'.' '{print $1}'
```

![Extracting the hex labels](/uploads/velvet-throne-17.png)

Each label is 4 bytes. XOR-ing it with `0x17` makes the first byte readable and the rest looks like padding. For the first label, `0x42 ^ 0x17 = 0x55`, which is `U`. Taking the first byte of each of the 19 labels gives the message.

**Answer:** `UNC3944_AXIOM_PWNED`

***

## Lessons learned

**What I learned**

- Spotting push bombing in Okta and tying it to a risky Azure AD sign-in.
- Reading a parent command line to see what a look-alike process really is.
- Rebuilding an implant's RC4 key from host data and decrypting a captured session in CyberChef.
- Recognising DNS tunnelling from long runs of queries to one domain with a 60-second TTL.

**What to take away**

- Use number matching or phishing-resistant MFA, and rate-limit or alert on repeated push prompts.
- Alert on service installs (event 4697) and on any process that launches `procdump` against `lsass.exe`.
- Keep service accounts away from workstations, and enable LSA protection.
- Watch the proxy for large uploads to cloud-looking domains, and the resolver for floods of unique subdomains.
- Block or monitor look-alike domains such as `azurecloud-monitor.com` and `s3-azure-cdn.com`.

***

## References

- [MITRE ATT&CK T1621: Multi-Factor Authentication Request Generation](https://attack.mitre.org/techniques/T1621/)
- [MITRE ATT&CK T1543.003: Windows Service](https://attack.mitre.org/techniques/T1543/003/)
- [MITRE ATT&CK T1003.001: LSASS Memory](https://attack.mitre.org/techniques/T1003/001/)
