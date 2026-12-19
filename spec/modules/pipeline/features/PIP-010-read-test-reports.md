---
id: PIP-010
title: Read the test report of any stack
module: pipeline
status: active
decisions: [ADR-035]
---
## Intent
spec works on any stack, so it reads the report file a test command writes in the formats most runners can produce, telling them apart by content: vitest or jest JSON, the Dart and Flutter JSON event stream, and JUnit XML, which pytest, Go, Gradle, Maven, .NET and most CI runners write. Each test becomes one name and one status.

## Behaviour
### S1: vitest or jest JSON
Given a report file holding {"testResults": [{"assertionResults": [{"title": "PRV-002/S1 Fallback enabled", "status": "passed"}, {"title": "PRV-002/S3 x", "status": "failed"}, {"title": "y", "status": "pending"}]}]}
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [{name "PRV-002/S1 Fallback enabled", status "passed"}, {name "PRV-002/S3 x", status "failed"}, {name "y", status "skipped"}] (R1)

### S2: The Dart and Flutter event stream
Given a report of one JSON event per line, as `dart test --reporter json` or `flutter test --machine` print it:
```text
{"protocolVersion":"0.1.1","runnerVersion":"1.31.1","type":"start","time":0}
{"test":{"id":1,"name":"loading test/prv_test.dart"},"type":"testStart"}
{"testID":1,"result":"success","skipped":false,"hidden":true,"type":"testDone"}
{"test":{"id":3,"name":"PRV-002 S1 Fallback enabled"},"type":"testStart"}
{"testID":3,"result":"success","skipped":false,"hidden":false,"type":"testDone"}
{"test":{"id":4,"name":"PRV-002/S3 Fallback provider also rate-limits"},"type":"testStart"}
{"testID":4,"error":"Expected: <4>","type":"error"}
{"testID":4,"result":"failure","skipped":false,"hidden":false,"type":"testDone"}
{"success":false,"type":"done"}
```
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [{name "PRV-002 S1 Fallback enabled", status "passed"}, {name "PRV-002/S3 Fallback provider also rate-limits", status "failed"}] (R2)

### S3: A Dart test file that does not compile
Given an event stream whose only test is the hidden "loading test/x_test.dart", done with result "error", and whose final event is {"type":"done","success":false}
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [{name "loading test/x_test.dart", status "failed"}] (R2)
And in the proof check, when the suite gives no path, the load failure is attributed to "test/x_test.dart" from that hidden result's name (R2)

### S4: Package output before the events
Given the lines "Resolving dependencies...", "Downloading packages...", "  clock 1.1.2 (1.1.3 available)" and "Got dependencies!", then the event stream of S2
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is the same as in S2 (R2)

### S5: A skipped Dart test
Given an event stream with a final {"type":"done","success":true} event and a test done with result "success" and skipped true
When the tests run through pipeline.RunTests
Then that pipeline.TestCase.status is "skipped"

### S6: JUnit XML
Given a report file holding:
```text
<?xml version="1.0"?><testsuites><testsuite name="s">
  <testcase classname="t" name="test_PRV_002_S1_fallback_enabled" time="0.1"/>
  <testcase classname="t" name="PRV-002&#x2F;S3 Provider&#39;s fallback &amp; rate limits"><failure message="x">boom</failure></testcase>
  <testcase classname="t" name="TestSET_001_S2Disable"><skipped/></testcase>
</testsuite></testsuites>
```
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [{name "test_PRV_002_S1_fallback_enabled", status "passed"}, {name "PRV-002/S3 Provider's fallback & rate limits", status "failed"}, {name "TestSET_001_S2Disable", status "skipped"}] (R3)

### S7: Text that is no report
Given a report file holding "not a report"
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error "the test report is neither JSON nor JUnit XML"

### S8: JSON in no known shape
Given a report file holding {"ok":true}
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error "the JSON test report is not in the vitest/jest or Dart format"

### S9: vitest or jest tell an assertion from an error
Given a vitest JSON report whose failed test "PRV-001/S4 Streams from gemini" has failureDetails [{"name": "TypeError"}] and failureMessages ["TypeError: gemini.stream is not a function\n    at ..."], and whose failed test "PRV-001/S5 Streams a reply" has failureDetails [{"name": "AssertionError"}]
When the tests run through pipeline.RunTests
Then pipeline.TestCase.failureKind of the first is "error" and pipeline.TestCase.firstErrorLine is "TypeError: gemini.stream is not a function" (R4)
And pipeline.TestCase.failureKind of the second is "assertion" (R4)

### S10: JUnit separates error from failure
Given a JUnit report whose testcase "PRV-001/S4 Streams from gemini" holds an "error" element with message "boom", and whose testcase "PRV-001/S5 Streams a reply" holds a "failure" element
When the tests run through pipeline.RunTests
Then pipeline.TestCase.failureKind of the first is "error" and pipeline.TestCase.firstErrorLine is "boom" (R4)
And pipeline.TestCase.failureKind of the second is "assertion" (R4)

### S11: A report that does not tell them apart
Given a vitest JSON report whose failed test has no failureDetails and no failureMessages
When the tests run through pipeline.RunTests
Then pipeline.TestCase.failureKind and pipeline.TestCase.firstErrorLine of that test are left out (R4)

### S12: XML that is not a JUnit report
Given a report file holding "<html><body><h1>502 Bad Gateway</h1></body></html>"
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error "the XML test report is not a complete JUnit report" (R3)
And pipeline.TestRun.tests is [] (R3)

### S13: A JUnit report cut off before its end
Given a report file holding "<testsuites><testsuite><testcase name=''PRV-002/S1 Fallback enabled''/>"
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error says the JUnit report ended before its root element closed (R3, R5)
And pipeline.TestRun.tests is [] (R5)

### S14: A JUnit report with no test cases
Given a report file holding a complete JUnit report whose "testsuite" holds no "testcase"
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [] and pipeline.TestRun.error is null (R3)

### S15: A quoted ']' in the DOCTYPE
Given a report file holding:
```text
<?xml version="1.0"?>
<!DOCTYPE testsuites [<!ENTITY example "a]b">]>
<testsuites><testsuite name="s">
  <testcase classname="t" name="PRV-002/S1 Fallback enabled"/>
</testsuite></testsuites>
```
When the tests run through pipeline.RunTests
Then pipeline.TestRun.tests is [{name "PRV-002/S1 Fallback enabled", status "passed"}] and pipeline.TestRun.error is null (R3)

### S16: A Dart or Flutter stream ends before the run is done
Given the event stream of S2 without its final "done" event
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error says the Dart or Flutter report has no final "done" event, and pipeline.TestRun.tests is [] (R2, R5)

### S17: A JSON report is cut off or malformed
Given the test report holds "{''success'':", "{''testResults'':[", or the closed but malformed "{''testResults'':,}"
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error "the report is cut off or is not valid JSON", and pipeline.TestRun.tests is [] (R5)

### S18: Jest marks an otherwise readable report as interrupted
Given a Jest JSON report holding {"wasInterrupted":true,"testResults":[{"assertionResults":[{"title":"PRV-002/S1 Fallback enabled","status":"passed"}]}]}
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error says Jest marked the run interrupted, and pipeline.TestRun.tests is [] (R5)

### S19: A Jest run-level error leaves no results
Given a Jest-format JSON report holding {"runExecError":{"message":"Global setup failed"},"testResults":[{"assertionResults":[{"title":"PRV-002/S1 Fallback enabled","status":"passed"}]}]}
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults, pipeline.TestRun.error includes "Global setup failed", and pipeline.TestRun.tests is [] (R5)

### S20: An XML suite failure is a failed result even without a failed test case
Given the command exits 0 and writes "<testsuites><testsuite name=''unit''><testcase name=''PRV-002/S1 Fallback enabled''/></testsuite><testsuite name=''integration''><error message=''Cannot load integration suite''/></testsuite></testsuites>"
When the developer runs "spec test --format json" through pipeline.RunTests
Then the CLI exits 1, pipeline.TestRun.error is null and pipeline.TestRun.tests contains only the passing test (R3, PIP-009/R1)
And with a "failure" element directly under "testsuite" instead of "error", the outcome is the same (R3)

### S21: The Dart runner says it closed before all tests completed
Given the Dart or Flutter event stream of S2 with its final event replaced by {"type":"done","success":null}
When the tests run through pipeline.RunTests
Then it fails with pipeline.NoTestResults and pipeline.TestRun.error "the Dart test runner closed before all tests completed", and pipeline.TestRun.tests is [] (R2, R5)

### S22: The report supplies identity for rerun matching
Given a first report and rerun give one failing and one passing "saves a draft", respectively
And the reports use one of the following formats, giving different values for the test's file or suite:
| format | where the report gives the identity |
| vitest or Jest JSON | the "name" of the file result that holds the assertion |
| Dart or Flutter events | the "path" of the suite whose "id" matches the test's "suiteID" in that run |
| JUnit XML | the "name" of the containing "testsuite" |
When the check compares the results through pipeline.CheckReport
Then the pass cannot clear the failure in each format because the file or suite differs (R1, R2, R3, PIP-032/R3)
And if neither report supplies the identity, the check compares the test names alone when unique in both runs (R1, R2, R3, PIP-032/R3)
And in vitest or Jest JSON, a named file result with "status" "failed" remains failed even if its assertions pass (R1, PIP-032/R3)

## Rules
- R1: In vitest or jest JSON, each assertion result is one test named by its title; "passed" and "failed" keep their status and every other status is "skipped". For rerun matching, a file result is identified by its non-blank "name" and is failed when its "status" is "failed". This is separate from the assertions in that "testResults" entry, which use the same file identity (PIP-032/R2, PIP-032/R3).
- R2: The event stream starts at the first line that is a JSON object with "protocolVersion" or a type of "start", "testStart" or "suite". A final "done" event is required by the [Dart test JSON Reporter Protocol](https://github.com/dart-lang/test/blob/master/pkgs/test/doc/json_reporter.md#doneevent). If that event has "success" null, the reason is "the Dart test runner closed before all tests completed" (R5). Lines before the stream and lines that are not JSON are ignored. A test is named at its "testStart" and gets its status at its "testDone": "failure" or "error" fail it, skipped true skips it, anything else passes it. A hidden test, the runner's own, is listed only when it fails. For a proof check, a hidden failed result named "loading <file>" attributes a load failure to the suite path if present, or to "<file>" if the suite gives no path. For rerun matching, a test's "suiteID" in "testStart" names a "suite" event's "id" in the same run; use that suite's "path" when non-blank. The numeric ID is not a cross-run identity (PIP-032/R2, PIP-032/R3).
- R3: Text starting with "<" is XML and counts as a JUnit report only when its root element is "testsuites" or "testsuite" and that element is closed; any other XML has no results, like unknown JSON. A report with a recognized JUnit root cut off before the document is complete is an early end (R5), not XML of an unknown format. A complete JUnit report with no "testcase" is a valid run of zero tests, as an empty vitest or jest report is. A "failure" or "error" element directly under a "testsuite" fails the suite, not a test case; a suite diagnostic uses its name and the first non-blank line of the element's "message", else its text (PIP-006/R12). A DOCTYPE before the root, with or without an internal subset in square brackets, does not make a report incomplete; a ']' or '[' inside a quoted literal of the subset (an entity value, say) does not end or open it. In a JUnit report each "testcase" with a name is one test, failed when it holds a "failure" or "error" element, skipped when it holds "skipped", else passed; names decode the five predefined entities and both decimal and hexadecimal numeric character references ([W3C XML 1.0 §4.1](https://www.w3.org/TR/xml/#sec-references), [§4.6](https://www.w3.org/TR/xml/#sec-predefined-ent)). For rerun matching, the enclosing "testsuite" supplies the test's suite identity when it has a non-blank "name" (PIP-032/R3).
- R4: A failed test gets pipeline.TestCase.failureKind from its report: in vitest or jest JSON, "assertion" when the failure's type name (its failureDetails name, else the name that starts its failure message) holds "Assertion" or "Expected", "error" for any other type; in the Dart stream, "assertion" for result "failure" and "error" for result "error"; in JUnit, "assertion" for a "failure" element and "error" for an "error" element. pipeline.TestCase.firstErrorLine is the first non-blank line of the failure message (JUnit: its "message" attribute, else the element's text). With no such information both are left out.

- R5: A report shows an early end only when a Dart or Flutter stream has no final "done" event or its final "done" has "success" null (R2), a recognized JUnit report is cut off (R3), a jest or vitest JSON report has "wasInterrupted" true or a top-level "runExecError" object, or a report that starts with "{" or "[" is not valid JSON and not a Dart or Flutter event stream. In the last case the reason is "the report is cut off or is not valid JSON", even when it never reached "testResults". Other reasons name the unfinished stream, cut-off document, interruption marker or run execution error, using the first non-blank line of the execution error's message when present. Partial tests do not appear in pipeline.TestRun.tests. In a finished report a failed test, a file that fails to load or a failed suite is a failure, not an early end, even when a failed file or suite reports no assertions. A complete JSON report with "success" false and fewer tests than expected does not by itself show an early end.

## Out of scope
- TAP, and any format not listed
- Test durations and displaying test failure messages beyond the first diagnostic line (R4)
