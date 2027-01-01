import uuid
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('tasks', '0003_project_workspace')]

    operations = [
        migrations.CreateModel(
            name='ProjectIntegration',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('github_repository', models.CharField(blank=True, max_length=200)),
                ('github_token_encrypted', models.TextField(blank=True)),
                ('webhook_secret_encrypted', models.TextField(blank=True)),
                ('ai_enabled', models.BooleanField(default=False)),
                ('groq_api_key_encrypted', models.TextField(blank=True)),
                ('groq_model', models.CharField(default='openai/gpt-oss-20b', max_length=150)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('project', models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name='integration', to='tasks.project')),
            ],
        ),
        migrations.CreateModel(
            name='PullRequestReview',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('repository', models.CharField(max_length=200)),
                ('pull_request_number', models.PositiveIntegerField()),
                ('head_sha', models.CharField(max_length=64)),
                ('delivery_id', models.CharField(blank=True, max_length=200)),
                ('status', models.CharField(choices=[('PENDING', 'Pending'), ('RUNNING', 'Running'), ('COMPLETED', 'Completed'), ('FAILED', 'Failed')], default='PENDING', max_length=20)),
                ('summary', models.TextField(blank=True)),
                ('comment_url', models.URLField(blank=True)),
                ('error_message', models.TextField(blank=True)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('project', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='pull_request_reviews', to='tasks.project')),
                ('task', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='pull_request_reviews', to='tasks.task')),
            ],
            options={'constraints': [models.UniqueConstraint(fields=('project', 'repository', 'pull_request_number', 'head_sha'), name='unique_project_pr_commit_review')]},
        ),
    ]
