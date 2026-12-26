import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from gmail_rules import keep_unmatched, classify, is_alert, is_person_sender, match_company, next_stage

def test_classify():
    assert classify("Your application was sent to Bain & Company", "") == "applied_ack"
    assert classify("Thank you for applying to Postman", "") == "applied_ack"
    assert classify("Next steps: HackerRank assessment", "Please complete the coding test") == "assessment"
    assert classify("Interview invitation - Software Engineer", "") == "interview"
    assert classify("Update on your application", "Unfortunately, we have decided not to move forward") == "rejection"
    assert classify("Offer letter - SDE", "We are pleased to extend an offer") == "offer"
    assert classify("Lunch on Friday?", "see you") == "other"

def test_alerts():
    assert is_alert("jobalerts-noreply@linkedin.com", "30 new jobs for Software Engineer")
    assert is_alert("x@naukri.com", "Jobs matching your profile")
    assert not is_alert("jobs-noreply@linkedin.com", "Your application was sent to Postman")

def test_match():
    cos = [("1", "Bain & Company"), ("2", "Postman"), ("3", "Purplle.com"), ("4", "ADA")]
    assert match_company(cos, "careers@postman.com", "Hello", "") == "2"
    assert match_company(cos, "jobs-noreply@linkedin.com", "Your application was sent to Bain & Company", "") == "1"
    assert match_company(cos, "hr@purplle.com", "Interview", "") == "3"
    assert match_company(cos, "a@b.com", "random", "nothing relevant") is None

def test_person():
    assert is_person_sender("priya.k@postman.com")
    assert not is_person_sender("newsletter@postman.com")
    assert not is_person_sender("no-reply@postman.com")

def test_unmatched_filter():
    assert keep_unmatched("Your application for Software Engineer", "applied_ack")
    assert keep_unmatched("Interview invitation: Frontend Developer", "interview")
    assert not keep_unmatched("Request #2944114: How would you rate the support you received?", "assessment")
    assert not keep_unmatched("You're Invited: Join an Outlier Welcome Session", "interview")
    assert not keep_unmatched("Cyber Week Savings: Take 50% off yearly plans!", "interview")
    assert not keep_unmatched("Your identity verification has been approved", "assessment")

def test_stage():
    assert next_stage("ready", "applied_ack") == "applied"
    assert next_stage("verify", "applied_ack") == "applied"
    assert next_stage("verify", "interview") == "interview"
    assert next_stage("verify", "rejection") == "rejected"
    assert next_stage("applied", "applied_ack") is None
    assert next_stage("interview", "assessment") is None
    assert next_stage("applied", "interview") == "interview"
    assert next_stage("interview", "rejection") == "rejected"
    assert next_stage("offer", "rejection") is None
    assert next_stage("tailoring", "other") is None

def test_positive_move_forward_not_rejection():
    assert classify("Application update", "We have decided to move forward with your application") == "other"
    assert classify("Application update", "We have decided not to move forward with your application") == "rejection"

if __name__ == "__main__":
    for n, f in list(globals().items()):
        if n.startswith("test_"): f(); print("PASS", n)

def test_receipt_not_interview():
    from gmail_rules import classify
    assert classify("Application to Cliperact successfully submitted", "If there's a match, we will make an email introduction. Interview tips.") == "applied_ack"
    assert classify("Next steps", "We'd like to invite you to a technical interview") == "interview"
    assert classify("Hello", "5 interview tips for developers") == "other"
