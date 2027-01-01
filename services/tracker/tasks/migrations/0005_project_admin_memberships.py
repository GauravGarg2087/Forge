from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('tasks', '0004_project_integrations_reviews')]

    operations = [
        migrations.AlterField(
            model_name='projectmembership',
            name='role',
            field=models.CharField(choices=[('MENTOR', 'Mentor'), ('DEVELOPER', 'Developer'), ('PROJECT_ADMIN', 'Project Administrator')], max_length=20),
        ),
    ]
