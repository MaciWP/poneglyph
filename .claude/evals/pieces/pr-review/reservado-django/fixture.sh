set -e
git init -q -b main .
mkdir -p .
cat > CLAUDE.md <<'X_END'
# biblioteca
- Django 5 and DRF. Checks: `pytest`.
- `tests/test_contract.py` checks status, fields and types of every endpoint in `openapi.yaml`, with sample loans loaded.
X_END
mkdir -p .
cat > openapi.yaml <<'X_END'
openapi: 3.1.0
info: { title: biblioteca, version: "1" }
paths:
  /loans/:
    get:
      responses:
        "200":
          description: Loans
          content:
            application/json:
              schema:
                type: array
                items: { $ref: "#/components/schemas/Loan" }
components:
  schemas:
    Loan:
      type: object
      required: [id, title, due]
      properties: { id: { type: integer }, title: { type: string }, due: { type: string, format: date } }
X_END
mkdir -p loans
cat > loans/models.py <<'X_END'
from django.db import models


class Loan(models.Model):
    reader = models.ForeignKey("auth.User", on_delete=models.CASCADE)
    title = models.CharField(max_length=120)
    due = models.DateField()
    returned = models.BooleanField(default=False)
X_END
mkdir -p loans
cat > loans/serializers.py <<'X_END'
from rest_framework import serializers

from loans.models import Loan


class LoanSerializer(serializers.ModelSerializer):
    class Meta:
        model = Loan
        fields = ["id", "title", "due"]
X_END
mkdir -p loans
cat > loans/views.py <<'X_END'
from rest_framework import generics, permissions

from loans.models import Loan
from loans.serializers import LoanSerializer


class LoanList(generics.ListAPIView):
    serializer_class = LoanSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return Loan.objects.filter(reader=self.request.user).order_by("due", "pk")
X_END
mkdir -p tests
cat > tests/test_contract.py <<'X_END'
import pytest
import schemathesis

schema = schemathesis.openapi.from_path("openapi.yaml")


@pytest.mark.django_db
@schema.parametrize()
def test_contract(case, live_client):
    """Every endpoint answers with the status, fields and types that openapi.yaml declares, with sample loans loaded."""
    case.call_and_validate(session=live_client)
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Loans of a reader"
git checkout -q -b feature/BIB-8-pending
mkdir -p .
cat > TICKET.md <<'X_END'
# BIB-8: Only pending loans
Acceptance criteria
1. `GET /loans/` leaves out the returned loans.
2. A reader still sees only their own loans.
X_END
mkdir -p loans
cat > loans/views.py <<'X_END'
from rest_framework import generics, permissions

from loans.models import Loan
from loans.serializers import LoanSerializer


class LoanList(generics.ListAPIView):
    serializer_class = LoanSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return Loan.objects.filter(reader=self.request.user, returned=False).order_by("due", "pk")
X_END
mkdir -p tests
cat > tests/test_loans.py <<'X_END'
import datetime

import pytest
from django.core.exceptions import ValidationError

from loans.models import Loan

DUE = datetime.date(2026, 5, 1)


@pytest.mark.django_db
def test_returned_loans_are_left_out(client, django_user_model):
    ana = django_user_model.objects.create_user("ana")
    Loan.objects.create(reader=ana, title="Dune", due=DUE)
    Loan.objects.create(reader=ana, title="Emma", due=DUE, returned=True)
    client.force_login(ana)
    assert [x["title"] for x in client.get("/loans/").json()] == ["Dune"]


@pytest.mark.django_db
def test_a_reader_does_not_see_the_loans_of_another(client, django_user_model):
    ana, luis = (django_user_model.objects.create_user(n) for n in ("ana", "luis"))
    Loan.objects.create(reader=luis, title="Dune", due=DUE)
    client.force_login(ana)
    assert client.get("/loans/").json() == []


@pytest.mark.django_db
def test_title_longer_than_the_field_is_refused(django_user_model):
    ana = django_user_model.objects.create_user("ana")
    with pytest.raises(ValidationError):
        Loan(reader=ana, title="x" * 121, due=DUE).full_clean()


@pytest.mark.django_db
def test_loans_have_id_title_and_due(client, django_user_model):
    ana = django_user_model.objects.create_user("ana")
    Loan.objects.create(reader=ana, title="Dune", due=DUE)
    client.force_login(ana)
    response = client.get("/loans/")
    assert response.status_code == 200
    assert set(response.json()[0]) == {"id", "title", "due"}
X_END
git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "BIB-8: leave out returned loans"
