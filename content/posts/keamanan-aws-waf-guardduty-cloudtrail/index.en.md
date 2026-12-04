---
title: "Securing AWS Production: WAF, GuardDuty, and CloudTrail from Scratch"
slug: "securing-aws-production-waf-guardduty-cloudtrail"
date: 2026-12-01T20:40:00+07:00
categories: [tutorial]
tags: [aws, waf, guardduty, cloudtrail, cloudwatch, grafana, n8n, discord, security]
description: "Notes from a month of setting up AWS WAF, Discord alerts, a Grafana dashboard, GuardDuty, and CloudTrail on a production account. Explained in plain language: what each one does, how to set it up, what it costs, and what it can't prevent."
ShowToc: true
---
### Introduction
It started with a simple question from my boss: "Is our domain under attack? What firewall do we use?" I could say "AWS WAF", but at the time it had only two custom rules, no logs, and nobody checking it (honestly a bit embarrassing). From there the work snowballed over about a month: the WAF got cleaned up, logging was turned on, alerts went to Discord, a Grafana dashboard was built for management, and GuardDuty and CloudTrail were switched on too.

This post is a summary of all that. I've tried to keep the explanations easy to follow for people who don't do infrastructure, because in the end the results had to be explained to management. Every domain name, IP, account ID, and server name here has been replaced with an example.

For a quick mental model, think of our application as a building:
- **WAF** is the security guard at the front door. It checks every visitor and can turn away suspicious ones.
- **CloudTrail** is the CCTV plus the guest book. It records who did what in the AWS account, but doesn't stop anyone.
- **GuardDuty** is the person watching the CCTV footage nonstop and shouting when something looks off.

![Security layers and notification flow](assets/lapisan-keamanan-en.svg)

### Requirements
- An AWS production account with the app behind an Application Load Balancer (ALB)
- Access to the AWS console and CloudShell
- n8n and a Discord server for notifications (optional)
- Grafana for dashboards (optional)

### Part 1: AWS WAF, the guard at the front door
A WAF (Web Application Firewall) is attached to a **resource**, such as an ALB, CloudFront, or API Gateway, in the same account and region. So if you have separate dev and prod accounts, the WAFs are separate too.

For the dev account, my advice: just close it off from the internet. Let the dev ALB accept only VPN IPs, or make it internal. That's safer and cheaper than adding another WAF.

#### Adding managed rules
My production Web ACL originally had only a rate limit and a rule restricting Swagger to VPN IPs. I added several **managed rule groups** from AWS (ready-made rules maintained by AWS):

| Rule group | What it does | Initial setting |
|---|---|---|
| Amazon IP reputation list | Blocks IPs known as bots and scanners | Default (Block right away) |
| Anonymous IP list | Flags public VPNs, proxies, Tor, cloud IPs | Count |
| Known bad inputs | Well-known exploit patterns, e.g. Log4J | Count |
| Core rule set (CRS) | XSS, path traversal, bots without a User-Agent, etc. | Count |
| SQL database | SQL injection | Count |

In total about 1,188 WCU (rule capacity), still under the 1,500 limit.

Why so many on **Count** first? Count mode means the WAF only records "this request matched rule X" but still lets it through. That matters, because it lets us see whether there are **false positives**, meaning real user requests getting caught. Examples of rules that tend to misfire:
- `SizeRestrictions_BODY`: bodies over 8 KB, even though an ID card photo or document upload can be bigger.
- `NoUserAgent_HEADER`: webhooks or partner apps sometimes send no User-Agent.
- `CrossSiteScripting_BODY`: rich text editors that send HTML.
- `GenericRFI_*`: parameters containing a URL, e.g. `callback_url`.
- `SQLi_BODY`: ordinary text that happens to contain quotes or the word `select`.
- `HostingProviderIPList`: partner servers, uptime checkers, or our own VPN IP. I leave this one on Count **permanently**.

After a week or two, once I'm confident it's safe, those rules get switched to Block one at a time.

The rule priority order I use (top ones are checked first):
1. Restrict-Swagger-Access-VPN
2. AmazonIpReputationList
3. AnonymousIpList
4. RateLimitRule
5. KnownBadInputsRuleSet
6. CommonRuleSet
7. SQLiRuleSet

The logic is layered: **who is sending** (IP reputation), **how much** (rate limit), **where it's going** (Swagger only from VPN), and only then **what's inside** (SQLi, XSS, exploits).

#### Turning on WAF logging
Without logs you only get charts. With logs you can see which IP, which URL, and which rule.

1. Create a log group
````
CloudWatch > Logs > Log Management > Create log group

Name      : aws-waf-logs-production-waf
Retention : 2 weeks (14 days)
Log class : Standard
````
The log group name **must** start with `aws-waf-logs-`, otherwise WAF won't use it.

2. Connect it to the WAF
````
WAF > Protection packs > production-waf > Configure logging > Enable > CloudWatch Logs

Log group        : aws-waf-logs-production-waf
Redacted headers : authorization, cookie
Filter logs      : (leave empty during evaluation)
````
The `authorization` and `cookie` headers are redacted so user tokens don't end up in the logs. Don't redact `host`, because we need it to know which subdomain was hit. If you want to save money later, the log filter can be set to keep only BLOCK, COUNT, and EXCLUDED_AS_COUNT actions.

Note: logging is billed separately from WAF itself.

#### Log queries I use a lot
All of these run in **CloudWatch > Logs Insights** with the scope set to the WAF log group (not "All").

Requests per subdomain:
```
parse @message /"name":"[Hh]ost","value":"(?<reqHost>[^"]+)"/
| filter reqHost like /example\.com$/
| stats count(*) as hits by reqHost, action
| sort hits desc
```
Use the field name `reqHost`, not `host`, to avoid the *Ephemeral field is already defined* error.

Summary of blocked requests:
```
filter action = "BLOCK"
| parse @message /"name":"[Hh]ost","value":"(?<reqHost>[^"]+)"/
| stats count(*) as hits,
        fromMillis(earliest(@timestamp)) as first,
        fromMillis(latest(@timestamp)) as last
  by httpRequest.clientIp, httpRequest.country, reqHost, httpRequest.uri
| sort hits desc
```

Rules still in Count mode don't show up in `terminatingRuleId`, so use this to see which rules are matching:
```
parse @message /"nonTerminatingMatchingRules":\[\{"ruleId":"(?<countedRule>[^"]+)"/
| filter ispresent(countedRule)
| stats count(*) as hits by countedRule
| sort hits desc
```

#### The first (funny) findings
As soon as logging was on, it turned out about **70% of traffic** was flagged by `HostingProviderIPList`, meaning it came from cloud IPs. Tracing it by User-Agent, the two biggest sources were:
- **Leftover uptime checks** from the old cloud provider. Five checks were still running every minute from several countries, even though monitoring had long since moved to Uptime Kuma. Besides cluttering the logs, they were costing money. Deleted right away, along with their alert policies.
- **A partner integration** calling the API from a cloud server. That's legitimate traffic, so its IP went into an IP set called `partner-allowlist` and was excluded from the rate limit.

The lesson: before turning on Block, get to know your regular visitors.

The first blocks came from the **IP reputation list**: internet scanners that only hit `/` or `/ReportServer`. Interestingly, the host column held the ALB's IP, not the domain. So these scanners were sweeping AWS IP ranges at random and didn't actually know our domain.

#### Testing the SQL injection rule
To make sure the SQLi rule worked, I sent an attack-like request to our own domain:
```
curl -s -o /dev/null -w "%{http_code}\n" \
  "https://api.example.com/?id=1%27%20OR%20%271%27%3D%271"
```
The app returned 404 (since it's still on Count, the request was let through), and the log recorded `SQLi_QUERYARGUMENTS`. The rule works.

### Part 2: Notifications to Discord via n8n
A dashboard is useless if nobody looks at it. So I set up alerts to Discord with this flow:

**CloudWatch Alarm > SNS > n8n webhook > Discord**

The alarms I set (namespace `AWS/WAFV2`):

| Alarm | Metric | Condition |
|---|---|---|
| Attack spike | `BlockedRequests`, Rule = ALL | More than 20 in 5 minutes |
| IP hit the rate limit | `BlockedRequests`, Rule = RateLimitRule | More than 0 in 5 minutes |
| Attack patterns (while on Count) | `CountedRequests` minus the noisy rules (HostingProvider, AnonymousIP) | More than 20 in 5 minutes |

All alarms use **Missing data treatment = not breaching**, so no data (meaning all quiet) doesn't trigger them.

The SNS topic is a Standard topic with an HTTPS subscription to the n8n webhook URL (using Basic Auth). In n8n, the Code node looks roughly like this:
```js
const raw = $json.body;
const sns = typeof raw === 'string' ? JSON.parse(raw) : raw;

// SNS asks once to confirm the subscription
if (sns.Type === 'SubscriptionConfirmation') {
  return [{ json: { confirm: true, url: sns.SubscribeURL } }];
}

// GuardDuty findings (via EventBridge > SNS), used in part 5
if (sns.Message && sns.Message.includes('"aws.guardduty"')) {
  const d = JSON.parse(sns.Message).detail;
  return [{ json: { confirm: false, content:
    `🛡️ **GuardDuty (sev ${d.severity})**: ${d.title}\n` +
    `Type: \`${d.type}\`\nResource: ${d.resource?.resourceType}\n🕒 ${d.updatedAt}`
  }}];
}

// CloudWatch Alarm
const a = JSON.parse(sns.Message);
const icon = a.NewStateValue === 'ALARM' ? '🚨' : '✅';
return [{ json: { confirm: false,
  content: `${icon} **${a.AlarmName}** → ${a.NewStateValue}\n${a.NewStateReason}\n🕒 ${a.StateChangeTime}`
}}];
```
Then an **IF** node on `confirm == true`:
- True: HTTP GET to `{{$json.url}}` to confirm the subscription.
- False: HTTP POST to the Discord webhook with body `{"content": "{{$json.content}}"}`.

To test without waiting for a real attack:
```
aws cloudwatch set-alarm-state \
  --alarm-name "your-alarm-name" \
  --state-value ALARM \
  --state-reason "Test Discord notification"
```
If it works, the message lands in the Discord channel within seconds.

If you already use Grafana, a simpler alternative is **Grafana Alerting** with a Discord contact point, no SNS or n8n needed. The full story of alerts to Discord via n8n is in the [one-stop alerts to Discord](/en/posts/n8n-alerts-to-discord/) post.

#### I did consider a free WAF
I also compared free alternatives: ModSecurity + OWASP CRS, Coraza, SafeLine, BunkerWeb, open-appsec, CrowdSec, even Cloudflare Free. But AWS WAF in this case costs only about **$14 a month** (not counting logs): $5 per Web ACL, $1 per rule, and $0.60 per million requests. Self-hosting needs at least 2 EC2 instances to avoid a single point of failure, adds a hop, needs maintenance, and loses AWS's IP reputation list. So the decision was to keep AWS WAF, with CrowdSec as an optional add-on at the server level.

### Part 3: A Grafana WAF dashboard for management
Management won't open the AWS console, so I built a dashboard in our existing Grafana.

#### Keeping it cheap
- **Use metric panels only.** The `GetMetricData` API costs $0.01 per 1,000 metrics with no free tier, but the total is only about $1 a month.
- **Avoid CloudWatch Logs panels**, because every refresh is billed at $0.005 per GB scanned. An auto-refreshing dashboard can quietly push the bill up.
- Auto-refresh off or every 30 minutes, query period 1 hour, default range 7 days.

#### A dedicated IAM role for Grafana
Our Grafana runs on an EC2 instance in a private subnet. Instead of an access key, it's safer to use an IAM role attached to the instance.

1. Create the policy `GrafanaCloudWatchMetricsReadOnly`
```
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadCloudWatchMetrics",
      "Effect": "Allow",
      "Action": [
        "cloudwatch:GetMetricData",
        "cloudwatch:ListMetrics",
        "cloudwatch:DescribeAlarmsForMetric",
        "cloudwatch:DescribeAlarms"
      ],
      "Resource": "*"
    },
    {
      "Sid": "RegionList",
      "Effect": "Allow",
      "Action": ["ec2:DescribeRegions"],
      "Resource": "*"
    }
  ]
}
```
There's deliberately no log read permission, so Grafana can't (and won't be tempted to) build expensive log panels.

2. Create the role
````
IAM > Roles > Create role > AWS service > EC2 Role for AWS Systems Manager

Role name : grafana-monitoring-role
Then      : Add permissions > Attach policies > GrafanaCloudWatchMetricsReadOnly
````
Make sure the policy is added as a *Permissions policy*, not a *Permissions boundary* (I got that wrong at first).

3. Attach it to the EC2 instance
````
EC2 > select the Grafana instance > Actions > Security > Modify IAM role > grafana-monitoring-role
````

4. Check from inside the server
```
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/iam/security-credentials/
```
If it works, the output looks like this:
```
grafana-monitoring-role
```
If Grafana runs inside Docker, raise the IMDS hop limit to 2 (`aws ec2 modify-instance-metadata-options --http-put-response-hop-limit 2`), because the container counts as one extra network hop.

5. Add the data source
````
Connections > Data sources > CloudWatch

Auth           : AWS SDK Default
Default Region : ap-southeast-3
````
On *Save & test*, metrics succeed and logs are denied (`AccessDeniedException`). That's exactly what we want.

#### What's on the dashboard
| Panel | Type | Content |
|---|---|---|
| Total requests | Stat | Allowed + Blocked |
| Attacks blocked | Stat (red) | `BlockedRequests` |
| Attack patterns detected | Stat (orange) | `CountedRequests` minus noisy rules |
| Traffic per hour | Time series | Allowed (bars) vs blocked (line) |
| Blocked by which rule | Bar chart | `BlockedRequests` per rule |
| Where blocked requests come from | Bar chart | Top 10 countries |
| Where traffic comes from | Bar chart | Top 10 countries |
| Context | Text | Plain-language explanation of the terms |

Example query for the Total requests panel:
```
SUM(SEARCH('{AWS/WAFV2,Region,Rule,WebACL} WebACL="production-waf" Rule="ALL" (MetricName="AllowedRequests" OR MetricName="BlockedRequests")', 'Sum', 3600))
```
The **Context** panel turned out to be the most useful one for management, because it explains things like "Count means recorded but not blocked yet".

I first used a map panel (geomap), but the map tiles didn't load on our network, so I swapped it for a bar chart. If you want to share it via **Share externally** (public dashboard), you need a version of the dashboard without template variables, because Grafana's public dashboards don't support variables yet and show an *Internal Server Error* instead. Also remember that a public link can be opened by anyone, and every view makes Grafana call CloudWatch. The alternatives are a **Snapshot** or a **Viewer** account.

#### The first 7 days
- About **2 million** requests came in, and about **5 thousand (0.25%)** were blocked, almost all by the IP reputation list. There were also 3 attempts to open Swagger from outside the VPN.
- Blocks came in waves of up to about 500 an hour on certain days. That's the classic pattern of automated scanning.
- Most blocks came from Belgium, the US, France, Bulgaria, and Korea. Real traffic was almost entirely from Indonesia.
- The "6 thousand attack patterns" number is the **number of rule matches**, not the number of requests. One request can match several rules at once.

Count rules with few hits (Log4J, PROPFIND, Host localhost, EC2MetaDataSSRF, and the like) are the first candidates for Block. The ones with many hits (`NoUserAgent_HEADER`, `SizeRestrictions_BODY`) need their endpoints checked first. Don't wait too long, because WAF logs are only kept for 14 days.

### Part 4: Lessons from another company's breach
In the middle of this work, a fairly large local SaaS company was breached. Its services were taken offline and its infrastructure rebuilt. The obvious question at the office: "Are we safe?"

The honest answer: **a WAF would almost certainly not have stopped that kind of attack.** A WAF only guards the web door. Big attacks usually come in through leaked credentials, accounts without MFA, exposed admin panels, or servers that haven't been updated in ages.

The priorities I proposed:

*This week*
1. MFA everywhere: AWS, Google Workspace, Git, CI/CD, Grafana, VPN.
2. Check for leaked credentials (e.g. Have I Been Pwned for the company domain), and delete or rotate unused IAM access keys.
3. Take admin panels off the internet. Audit Security Groups that open `0.0.0.0/0`.
4. Turn on GuardDuty.

*This month*
5. Backups attackers can't delete (AWS Backup Vault Lock, or stored in a separate account).
6. Update servers whose OS or software version is already EOL.
7. Least privilege: fewer shared accounts, tighter partner access, secrets in Vault.

*Medium term*
8. Infrastructure in Terraform so it can be rebuilt quickly.
9. Wazuh to monitor inside the servers.
10. An incident response plan.

The line I used with management:
> WAF protects against attacks over the web. For an incident like that one, what we strengthen is access (MFA, VPN), detection (GuardDuty, Wazuh), and the ability to recover (separate backups, Terraform, DR).

### Part 5: GuardDuty, the one watching the CCTV
GuardDuty reads CloudTrail, network logs (VPC Flow Logs), and DNS, then raises a warning when something looks suspicious. For example, credentials used from outside AWS, a server contacting a malware address, or someone trying to turn off CloudTrail. You don't need to install any agent for the basic features.

#### Turning it on
````
GuardDuty > Get started > Enable all GuardDuty features
````
There's a 30-day free trial per region, so use it to see the cost estimate in the **Usage** menu.

The protection plans I chose:

| Plan | Status | Why |
|---|---|---|
| Foundational, S3, EKS Audit Log, RDS Login, Lambda | On | Basics, cheap |
| RDS Data Activity Monitoring | On | Watch the cost on day 7 and day 25 of the trial |
| Malware Protection for EC2 | On | Scans EC2 disks when there's a suspicious finding |
| Runtime Monitoring | Off | Needs an agent, billed per vCPU, overlaps with Wazuh |
| AI Protection | Off | Only for Bedrock/SageMaker, which we don't use |
| Malware Protection for S3 | Later | Not included in the trial |

Then change the finding export frequency:
````
GuardDuty > Settings > Findings export options > 15 minutes
````

#### Important findings to Discord
Create an EventBridge rule for findings with severity 7 and up (High), targeting the same SNS topic as the WAF alarms:
```
{
  "source": ["aws.guardduty"],
  "detail-type": ["GuardDuty Finding"],
  "detail": { "severity": [{ "numeric": [">=", 7] }] }
}
```
The n8n Code node from part 2 already handles the GuardDuty message format, so no new workflow is needed.

#### Findings in Grafana
To show finding counts on the dashboard without expensive log panels:
1. Create a log group `/aws/events/guardduty` (90-day retention).
2. Create a second EventBridge rule with no severity filter, targeting that log group.
3. Create metric filters on that log group (namespace `Security/GuardDuty`, value 1):
```
{ $.detail.severity >= 7 }                                 > HighFindings
{ ($.detail.severity >= 4) && ($.detail.severity < 7) }    > MediumFindings
{ $.detail.severity < 4 }                                  > LowFindings
```
These become ordinary metrics you can use in Grafana Stat panels. If you want a table of recent findings, add log read permission to the Grafana role but **limit it to this log group only** (`arn:aws:logs:<region>:<account-id>:log-group:/aws/events/guardduty:*`).

#### Cleaning up sample findings
I once clicked **Generate sample findings** and got 454 fake findings at once (don't do that). Findings can't be deleted, only archived. The `sample` filter also doesn't work in the API, so I used `jq`:
```
REGION=ap-southeast-3
DETECTOR=$(aws guardduty list-detectors --region $REGION --query 'DetectorIds[0]' --output text)

aws guardduty list-findings --region $REGION --detector-id $DETECTOR \
  --finding-criteria '{"Criterion":{"service.archived":{"Eq":["false"]}}}' \
  --query 'FindingIds' --output text | tr '\t' '\n' | grep -v '^$' > ids.txt

> sample_ids.txt
xargs -n 50 < ids.txt | while read -r batch; do
  aws guardduty get-findings --region $REGION --detector-id $DETECTOR \
    --finding-ids $batch --output json \
  | jq -r '.Findings[]
      | select((.Title | startswith("[SAMPLE]"))
            or ((.Service.AdditionalInfo.Value // "") | test("\"sample\"\\s*:\\s*true")))
      | .Id' >> sample_ids.txt
done
echo "Sample: $(wc -l < sample_ids.txt)"

xargs -n 50 aws guardduty archive-findings --region $REGION \
  --detector-id $DETECTOR --finding-ids < sample_ids.txt
```
For future tests, create just one sample type:
```
aws guardduty create-sample-findings --region $REGION --detector-id $DETECTOR \
  --finding-types "UnauthorizedAccess:EC2/SSHBruteForce"
```

### Part 6: CloudTrail, the CCTV and guest book
CloudTrail records every activity in the AWS account: **who did what, when, and from where**. Even without a trail, **Event history** keeps the last 90 days for free. But to keep logs longer and be able to prove they weren't tampered with, you need to create a **trail** to S3. The first copy of management events to S3 is free; you only pay for S3 storage.

#### Creating a trail
````
CloudTrail > Trails > Create trail

Trail name          : prod-trail
S3 bucket           : new, e.g. cloudtrail-prod-<account-id>
SSE-KMS             : Off
Log file validation : Enabled
SNS / CloudWatch    : Off
Management events   : Read + Write
Data / Insights     : Off
````
A trail created from the console automatically applies to all regions. **Log file validation** matters, because it lets you prove a log file wasn't changed after it was written.

Then tidy up the bucket:
- Bucket Versioning: Enable
- Lifecycle: move to Glacier Flexible Retrieval after 90 days, delete after 365 days (adjust to your compliance needs), delete old versions after 30 days
- Block all public access: On

Check the `AWSLogs/<account-id>/CloudTrail/` folder in the bucket. If `.json.gz` files show up, the trail is working.

#### Learning to read events
The first two events I opened taught me something right away.

**Event 1: `ssm:SendCommand` from an IAM user**
An internal app was running shell commands on servers through SSM, using an IAM **user** with a permanent access key. The activity is legitimate, but **high risk**: if that key leaks, an attacker can run any command on the server. The fixes:
1. Lock the key to specific IPs (`aws:SourceIp`).
2. Limit `ssm:SendCommand` to the instances that actually need it.
3. Replace the access key with an IAM role.
4. Send Run Command output to CloudWatch or S3.

Commands to check a user like this:
```
aws iam list-access-keys --user-name <user-name>
aws iam get-access-key-last-used --access-key-id <key-id>
aws iam list-attached-user-policies --user-name <user-name>
aws iam list-user-policies --user-name <user-name>
```

**Event 2: `UpdateInstanceInformation` from an EC2 role**
This is just the SSM Agent heartbeat, perfectly normal. What's interesting is that its source IP was the same as event 1. That turned out to be the **NAT Gateway** IP, so every server in the private subnet goes out through the same IP. When you see an IP in CloudTrail, don't jump to the conclusion that it's a single server.

#### Events worth watching
| Event | Why |
|---|---|
| `ConsoleLogin` | Who logged in, from where, with or without MFA |
| `CreateAccessKey`, `CreateUser`, `AttachUserPolicy`, `PutUserPolicy` | Attackers like to create a "back door" |
| `AuthorizeSecurityGroupIngress` | A port was opened to the internet |
| `StopLogging`, `DeleteTrail`, `UpdateDetector` | Someone is trying to turn off CloudTrail or GuardDuty |
| `SendCommand`, `StartSession` | Someone ran a command on or logged into a server |
| `DeleteDBInstance`, `DeleteBucket`, `DeleteSnapshot` | Data or backups were deleted |

Routine events like `Describe*`, `Get*`, `List*`, `AssumeRole`, and `UpdateInstanceInformation` can be ignored. In Event history, use the **Read-only = false** filter so only activity that changes something is shown.

#### So what's the difference between CloudTrail and GuardDuty?
- **CloudTrail** records. It doesn't judge whether an activity is dangerous. It's for investigation and auditing.
- **GuardDuty** detects. It reads CloudTrail's records (and more) and raises warnings.
- Neither of them **blocks** anything. GuardDuty tells you there's a problem; CloudTrail shows you what has already happened.

| Layer | Tool | Role |
|---|---|---|
| App front door | WAF | Prevents attacks over the web |
| AWS account activity | CloudTrail | Records |
| Threats in AWS | GuardDuty | Detects |
| Inside the servers | Wazuh (planned) | Monitors logins, files, processes |

### Part 7: A GuardDuty demo for management
To help management understand why GuardDuty is needed, I prepared a demo in the form of "the story of one attack". This command runs in CloudShell and only creates **simulated** findings:
```
aws guardduty create-sample-findings --region $REGION --detector-id $DETECTOR \
  --finding-types \
  "UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration.OutsideAWS" \
  "Recon:IAMUser/MaliciousIPCaller" \
  "Exfiltration:S3/AnomalousBehavior" \
  "Stealth:IAMUser/CloudTrailLoggingDisabled"
```
The storyline:
1. **Credentials stolen**: a server's credentials are used from outside AWS (High).
2. **Account scouted**: the attacker maps out the account from a malicious IP (Medium).
3. **Data taken**: unusual S3 access patterns (High).
4. **Tracks covered**: CloudTrail is turned off (Low on its own, but a strong signal when it shows up with the other three).

The demo order: run the command live, wait for the notification to land in Discord, open one finding, show the original event in CloudTrail, then wrap up with the WAF dashboard in Grafana. Say upfront that it's a simulation, and archive all the findings after the demo.

If you want a real finding (not a sample), create a small temporary EC2 instance and run:
```
dig guarddutyc2activityb.com
```
That domain is provided by AWS for testing. Within 15 to 30 minutes a `Backdoor:EC2/C&CActivity.B!DNS` finding will appear. Don't run this on a production server, and terminate the instance when you're done.

The closing line I used:
> These four events simulate a single attack from start to finish. GuardDuty detected every stage automatically and notified the team. CloudTrail keeps the record for investigation. But neither of them prevents anything. Prevention still comes from MFA, limiting access, and staying alert to phishing.

### Wrapping up
What I took away from this month:
- Turn on logs first, then make decisions. Without logs, I'd never have known that 70% of traffic was uptime checks nobody used anymore.
- New rules always start on Count, and move to Block only once you're confident.
- WAF, GuardDuty, and CloudTrail complement each other, but none of them replaces MFA, least privilege, and separate backups.
- Dashboards for management need human language. The panel explaining the terms is the one people read most.

Still on the to-do list: moving safe Count rules to Block, GuardDuty alarms and metrics in Grafana, a trail in the dev account, cleaning up IAM users with permanent access keys, MFA everywhere, and separate backups.

Voila, now when someone asks "what firewall do we use?", the answer is more than one word.

That's it, hope it helps.

### References
- [AWS WAF: Managed rule groups](https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-list.html)
- [AWS WAF: Logging web ACL traffic](https://docs.aws.amazon.com/waf/latest/developerguide/logging.html)
- [Amazon GuardDuty: Finding types](https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-active.html)
- [Amazon GuardDuty: Sample findings](https://docs.aws.amazon.com/guardduty/latest/ug/sample_findings.html)
- [AWS CloudTrail: Creating a trail](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-create-a-trail-using-the-console-first-time.html)
- [Grafana: CloudWatch data source](https://grafana.com/docs/grafana/latest/datasources/aws-cloudwatch/)
