from django.db import migrations, models


LEGACY_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001"


class Migration(migrations.Migration):
    dependencies = [("tasks", "0002_membercache")]

    operations = [
        migrations.AddField(
            model_name="project",
            name="workspace_id",
            field=models.CharField(db_index=True, default=LEGACY_WORKSPACE_ID, max_length=36),
        ),
    ]