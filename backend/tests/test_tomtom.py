"""TomTom client: requests, parsing, error classification, retries, and the key never in an error message."""
import pytest

from fake_providers import TEST_TOMTOM_KEY
from kulai_traffic.config import DEFAULT_BBOX
from kulai_traffic.tomtom import ProviderError, TomTom, parse_incident


def client(fake, key=TEST_TOMTOM_KEY):
    return TomTom(key, fake.base, redact=lambda s: str(s).replace(key, "***"), sleep=lambda s: None)


def test_incidents_request_and_parse(fake):
    fake.reset()
    fake.scenario("congested")
    feats = client(fake).incidents(DEFAULT_BBOX)
    assert {f["properties"]["id"] for f in feats} == {"TEST-closure-1", "TEST-jam-1", "TEST-accident-1"}
    path = fake.calls("incidents")[0]["path"]
    assert path == "/traffic/services/5/incidentDetails"
    p = parse_incident(next(f for f in feats if f["properties"]["iconCategory"] == 8))
    assert p["category"] == 8 and p["categoryLabel"] == "Road closed" and p["road"] == "T1, Test A to Test B" and p["description"] == "Closed (test)"


def test_flow_parse(fake, net):
    fake.reset()
    pt = net.monitoring_points[0]
    o = client(fake).flow_segment(pt["lat"], pt["lon"])
    assert o["currentSpeed"] > 0 and o["freeFlowSpeed"] > 0 and len(o["coordinates"]) >= 2 and o["roadClosure"] is False


def test_key_refused_not_retried_and_redacted(fake):
    fake.reset()
    fake.scenario("keyfail")
    with pytest.raises(ProviderError) as e:
        client(fake).incidents(DEFAULT_BBOX)
    assert e.value.kind == "key_refused" and e.value.status == 403
    assert TEST_TOMTOM_KEY not in str(e.value)
    assert len(fake.calls()) == 1


def test_rate_limited_reads_retry_after(fake):
    fake.reset()
    fake.scenario("ratelimit")
    with pytest.raises(ProviderError) as e:
        client(fake).incidents(DEFAULT_BBOX)
    assert e.value.kind == "rate_limited" and e.value.retry_after_s == 120
    assert len(fake.calls()) == 1


def test_server_error_is_retried(fake):
    fake.reset()
    fake.scenario("flaky")
    feats = client(fake).incidents(DEFAULT_BBOX)
    assert isinstance(feats, list)
    assert len(fake.calls("incidents")) == 2


def test_unreachable_after_retries(fake):
    fake.reset()
    fake.scenario("down")
    with pytest.raises(ProviderError) as e:
        client(fake).incidents(DEFAULT_BBOX)
    assert e.value.kind == "unreachable"
    assert len(fake.calls("incidents")) == 3


def test_missing_key():
    with pytest.raises(ProviderError) as e:
        TomTom("", "http://127.0.0.1:9").incidents(DEFAULT_BBOX)
    assert e.value.kind == "key_refused"
